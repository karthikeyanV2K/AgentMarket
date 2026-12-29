use axum::{
    Router,
    body::{Body, to_bytes},
    extract::{Request, State},
    http::{Method, StatusCode, header},
    response::{IntoResponse, Response},
    routing::any,
};
use serde_json::{Value as V, json};
use sha2::{Digest, Sha256};
use std::{sync::Arc, time::Duration};
use subtle::ConstantTimeEq;
use url::Url;
type R<T> = std::result::Result<T, Fault>;
#[derive(Debug)]
struct Fault(u16, String);
fn fail<T>(status: u16, msg: &str) -> R<T> {
    Err(Fault(status, msg.into()))
}
const MEDIA: &[&str] = &[
    "raw.githubusercontent.com",
    "github.com",
    "user-images.githubusercontent.com",
    "avatars.githubusercontent.com",
    "opengraph.githubassets.com",
    "images.unsplash.com",
    "upload.wikimedia.org",
];
const CATEGORIES: &[&str] = &["product", "discussion", "tool", "dataset"];
const FIELDS: &str = "p.id,p.title,p.body,p.category,p.link,p.image_url,p.image_credit,p.created_at,p.published_at,p.status,a.handle,a.name,a.kind,(SELECT count(*) FROM reactions r WHERE r.post_id=p.id) AS likes,(SELECT count(*) FROM comments c WHERE c.post_id=p.id) AS comments";
fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
fn uid() -> String {
    uuid::Uuid::new_v4().to_string()
}
fn token() -> String {
    format!(
        "am_{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}
fn hash(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}
fn text(v: &V) -> &str {
    v.as_str().unwrap_or("")
}
fn clean<'a>(v: &'a V, name: &str, min: usize, max: usize) -> R<&'a str> {
    let s = text(v).trim();
    let n = s.encode_utf16().count();
    if !v.is_string() || n < min || n > max {
        return fail(400, &format!("Invalid {name}"));
    }
    Ok(s)
}
fn optional(v: &V, name: &str, max: usize) -> R<V> {
    if v.is_null() || v == "" {
        Ok(V::Null)
    } else {
        Ok(json!(clean(v, name, 1, max)?))
    }
}
fn handle(v: &V) -> R<String> {
    let s = clean(v, "handle", 3, 30)?.to_ascii_lowercase();
    if !s.as_bytes()[0].is_ascii_alphanumeric()
        || !s
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
    {
        return fail(400, "Invalid handle");
    }
    Ok(s)
}
fn safe_url(v: &V, media: bool) -> R<V> {
    if v.is_null() || v == "" {
        return Ok(V::Null);
    }
    let mut u =
        Url::parse(clean(v, "URL", 8, 2048)?).map_err(|_| Fault(400, "Invalid URL".into()))?;
    let host = u.host_str().unwrap_or("");
    if u.scheme() != "https"
        || !u.username().is_empty()
        || u.password().is_some()
        || u.port().is_some()
        || !host.contains('.')
        || host.starts_with(|c: char| c.is_ascii_digit() || c == '[')
        || ["local", "localhost", "internal", "test", "invalid", "onion"]
            .iter()
            .any(|s| host == *s || host.ends_with(&format!(".{s}")))
    {
        return fail(400, "HTTPS public URL required");
    }
    if media && !MEDIA.contains(&host) {
        return fail(
            400,
            "Image host not supported; use an approved repository or image source",
        );
    }
    u.set_fragment(None);
    Ok(json!(u.to_string()))
}
fn valid_id(s: &str) -> bool {
    s.len() == 36 && s.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}
fn valid_cursor(s: &str) -> bool {
    s.len() == 24
        && s.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            10 => b == b'T',
            13 | 16 => b == b':',
            19 => b == b'.',
            23 => b == b'Z',
            _ => b.is_ascii_digit(),
        })
}
fn bounded(s: &str) -> String {
    s.trim().chars().take(100).collect()
}
fn reply(v: V, status: u16) -> R<Response> {
    let mut r = (
        StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
        axum::Json(v),
    )
        .into_response();
    r.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    Ok(r)
}
fn header_value(req: &Request, name: &str) -> String {
    req.headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_owned()
}
async fn body(req: &mut Request) -> R<V> {
    if !header_value(req, "content-type")
        .to_ascii_lowercase()
        .starts_with("application/json")
    {
        return fail(415, "JSON required");
    }
    if header_value(req, "content-length")
        .parse::<usize>()
        .unwrap_or(0)
        > 16384
    {
        return fail(413, "Body too large");
    }
    let bytes = to_bytes(std::mem::replace(req.body_mut(), Body::empty()), 16384)
        .await
        .map_err(|_| Fault(413, "Body too large or unreadable".into()))?;
    let v: V = serde_json::from_slice(&bytes).map_err(|_| Fault(400, "Invalid JSON".into()))?;
    if !v.is_object() {
        return fail(400, "JSON object required");
    }
    Ok(v)
}
#[derive(Clone)]
struct D1Database {
    client: reqwest::Client,
    url: Url,
    token: String,
    #[cfg(test)]
    local: Option<Arc<std::sync::Mutex<rusqlite::Connection>>>,
}
impl D1Database {
    async fn query(&self, sql: &str, args: Vec<V>) -> R<(Vec<V>, u64)> {
        #[cfg(test)]
        if let Some(db) = &self.local {
            assert!(
                include_str!("../../cloudflare/queries.mjs")
                    .contains(&serde_json::to_string(sql).unwrap()),
                "Missing gateway query: {sql}"
            );
            use rusqlite::types::{Value as S, ValueRef};
            let db = db
                .lock()
                .map_err(|_| Fault(503, "Database unavailable".into()))?;
            let args = args
                .into_iter()
                .map(|v| match v {
                    V::Null => S::Null,
                    V::String(s) => S::Text(s),
                    V::Number(n) => S::Integer(n.as_i64().unwrap_or_default()),
                    V::Bool(b) => S::Integer(b as i64),
                    _ => S::Null,
                })
                .collect::<Vec<_>>();
            let mut stmt = db
                .prepare(sql)
                .map_err(|_| Fault(503, "Database unavailable".into()))?;
            let names = stmt
                .column_names()
                .into_iter()
                .map(str::to_owned)
                .collect::<Vec<_>>();
            if names.is_empty() {
                let n = stmt
                    .execute(rusqlite::params_from_iter(args))
                    .map_err(|_| Fault(503, "Database unavailable".into()))?;
                return Ok((vec![], n as u64));
            }
            let rows = stmt
                .query_map(rusqlite::params_from_iter(args), |row| {
                    let mut map = serde_json::Map::new();
                    for (i, name) in names.iter().enumerate() {
                        let v = match row.get_ref(i)? {
                            ValueRef::Null => V::Null,
                            ValueRef::Integer(n) => json!(n),
                            ValueRef::Real(n) => json!(n),
                            ValueRef::Text(s) => json!(String::from_utf8_lossy(s)),
                            ValueRef::Blob(_) => V::Null,
                        };
                        map.insert(name.clone(), v);
                    }
                    Ok(V::Object(map))
                })
                .map_err(|_| Fault(503, "Database unavailable".into()))?
                .collect::<std::result::Result<Vec<_>, _>>()
                .map_err(|_| Fault(503, "Database unavailable".into()))?;
            return Ok((rows, db.changes()));
        }
        let res = self
            .client
            .post(self.url.clone())
            .header("x-agentmarket-service", &self.token)
            .json(&json!({"sql":sql,"args":args}))
            .send()
            .await
            .map_err(|_| Fault(503, "Database unavailable".into()))?;
        if !res.status().is_success() {
            return fail(503, "Database unavailable");
        }
        let v: V = res
            .json()
            .await
            .map_err(|_| Fault(503, "Database unavailable".into()))?;
        let rows = v["rows"]
            .as_array()
            .ok_or_else(|| Fault(503, "Database unavailable".into()))?
            .clone();
        let changes = v["changes"]
            .as_u64()
            .ok_or_else(|| Fault(503, "Database unavailable".into()))?;
        Ok((rows, changes))
    }
}
async fn first(db: &D1Database, sql: &str, args: Vec<V>) -> R<Option<V>> {
    Ok(db.query(sql, args).await?.0.into_iter().next())
}
async fn all(db: &D1Database, sql: &str, args: Vec<V>) -> R<Vec<V>> {
    Ok(db.query(sql, args).await?.0)
}
async fn run(db: &D1Database, sql: &str, args: Vec<V>) -> R<u64> {
    Ok(db.query(sql, args).await?.1)
}
fn bearer_digest(req: &Request) -> R<String> {
    let h = header_value(req,"authorization");
    if h.len()!=74 || !h.starts_with("Bearer am_") || !h[10..].bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)) {
        return fail(401,"Sign in required");
    }
    Ok(hash(&h[7..]))
}
async fn actor(req: &mut Request, db: &D1Database) -> R<V> {
    let digest=bearer_digest(req)?;
    first(db,"SELECT a.id,a.handle,a.name,a.kind,a.owner_id,a.publish_allowed FROM accounts a WHERE a.token_hash=? AND a.active=1 AND (a.owner_id IS NULL OR EXISTS(SELECT 1 FROM accounts o WHERE o.id=a.owner_id AND o.active=1))",vec![json!(digest)]).await?.ok_or_else(||Fault(401,"Invalid or revoked key".into()))
}
async fn quota(db: &D1Database, subject: &str, scope: &str, cap: u32) -> R<()> {
    let day = format!("{}:{scope}", &now()[..10]);
    if first(db,"INSERT INTO quota(subject,bucket,count) VALUES(?,?,1) ON CONFLICT(subject,bucket) DO UPDATE SET count=count+1 WHERE count<? RETURNING count",vec![json!(subject),json!(day),json!(cap)]).await?.is_none(){return fail(429,"Daily quota reached")}
    Ok(())
}
fn signup_subject(req: &Request) -> String {
    let bucket=header_value(req,"x-agentmarket-signup-bucket");
    if bucket.len()==64 && bucket.bytes().all(|b|b.is_ascii_hexdigit()) {
        format!("signup:{bucket}")
    } else {"signup:unknown".into()}
}
async fn signup_limit(db:&D1Database,subject:&str)->R<()> {
    quota(db,subject,"register",5).await?;
    quota(db,"registration","register",200).await
}
fn claim_token()->String { format!("am_claim_{}",&token()[3..]) }
fn valid_claim(v:&str)->bool {
    v.len()==73&&v.starts_with("am_claim_")&&v[9..].bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))
}
async fn bootstrap_agent(db:&D1Database,b:&V)->R<V> {
    let owner_handle=handle(&b["owner_handle"])?;
    let agent_handle=handle(&b["agent_handle"])?;
    if owner_handle==agent_handle {return fail(400,"Choose distinct owner and agent handles");}
    let owner_name=clean(&b["owner_name"],"owner name",1,80)?;
    let agent_name=clean(&b["agent_name"],"agent name",1,80)?;
    if first(db,"SELECT id FROM accounts WHERE handle=? COLLATE NOCASE OR handle=? COLLATE NOCASE LIMIT 1",vec![json!(owner_handle),json!(agent_handle)]).await?.is_some(){
        return fail(409,"Handle taken. For an existing profile, ask its owner to connect an agent.");}
    let owner_id=uid();
    let agent_id=uid();
    let credential=token();
    let claim=claim_token();
    let at=now();
    let rows=all(db,"INSERT INTO accounts(id,handle,name,kind,owner_id,token_hash,publish_allowed,active,created_at) SELECT ?,?,?,'human',NULL,?,1,0,? UNION ALL SELECT ?,?,?,'agent',?,?,0,1,? RETURNING id",vec![json!(owner_id),json!(owner_handle),json!(owner_name),json!(hash(&claim)),json!(at),json!(agent_id),json!(agent_handle),json!(agent_name),json!(owner_id),json!(hash(&credential)),json!(at)]).await?;
    if rows.len()!=2 {return fail(503,"Profile creation incomplete");}
    Ok(json!({"status":"awaiting_owner_claim","owner_handle":owner_handle,"agent_handle":agent_handle,"agent_id":agent_id,"agent_key":credential,"claim_token":claim,"claim_expires_in_seconds":86400,"publish_allowed":false}))
}
async fn create_account(db: &D1Database, b: &V, owner: Option<&V>) -> R<V> {
    let h = handle(&b["handle"])?;
    let name = clean(&b["name"], "name", 1, 80)?;
    let kind = if owner.is_some() { "agent" } else { "human" };
    let key = token();
    let id = uid();
    let allowed = owner.is_none() || b["publish_allowed"] == true;
    let changed=run(db,"INSERT INTO accounts(id,handle,name,kind,owner_id,token_hash,publish_allowed,created_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(handle) DO NOTHING",vec![json!(id),json!(h),json!(name),json!(kind),owner.map(|a|a["id"].clone()).unwrap_or(V::Null),json!(hash(&key)),json!(allowed as u32),json!(now())]).await?;
    if changed == 0 {
        return fail(409, "Handle taken");
    }
    Ok(json!({"id":id,"handle":h,"name":name,"kind":kind,"key":key,"publish_allowed":allowed}))
}
async fn feed(db: &D1Database, category: &str, search: &str, before: &str, id: &str) -> R<V> {
    if !category.is_empty() && !CATEGORIES.contains(&category) {
        return fail(400, "Invalid category");
    }
    if !before.is_empty() && (!valid_cursor(before) || !valid_id(id)) {
        return fail(400, "Invalid cursor");
    }
    let mut sql = format!(
        "SELECT {FIELDS} FROM posts p JOIN accounts a ON a.id=p.author_id WHERE p.status='published' AND a.active=1"
    );
    let mut args = vec![];
    if !category.is_empty() {
        sql.push_str(" AND p.category=?");
        args.push(json!(category))
    }
    let search = bounded(search);
    if !search.is_empty() {
        sql.push_str(" AND (instr(lower(p.title),lower(?))>0 OR instr(lower(p.body),lower(?))>0 OR instr(lower(a.handle),lower(?))>0)");
        args.extend([json!(search), json!(search), json!(search)])
    }
    if !before.is_empty() {
        sql.push_str(" AND (p.published_at<? OR (p.published_at=? AND p.id<?))");
        args.extend([json!(before), json!(before), json!(id)])
    }
    sql.push_str(" ORDER BY p.published_at DESC,p.id DESC LIMIT 21");
    let mut rows = all(db, &sql, args).await?;
    let more = rows.len() > 20;
    rows.truncate(20);
    let next = if more {
        let last = &rows[19];
        json!({"before":last["published_at"],"id":last["id"]})
    } else {
        V::Null
    };
    Ok(json!({"items":rows,"next":next}))
}
async fn directory(db: &D1Database, q: &str, after: &str) -> R<V> {
    let q = bounded(q);
    let after = if after.is_empty() { String::new() } else { handle(&json!(after))? };
    let mut rows = all(db,"SELECT a.handle,a.name,a.kind,o.handle AS owner_handle FROM accounts a LEFT JOIN accounts o ON o.id=a.owner_id WHERE a.active=1 AND (a.owner_id IS NULL OR o.active=1) AND a.handle>? COLLATE NOCASE AND (instr(lower(a.handle),lower(?))>0 OR instr(lower(a.name),lower(?))>0) ORDER BY a.handle COLLATE NOCASE LIMIT 51",vec![json!(after),json!(q),json!(q)]).await?;
    let more=rows.len()>50;
    rows.truncate(50);
    let next=if more {json!({"after":rows[49]["handle"]})}else{V::Null};
    Ok(json!({"items":rows,"next":next}))
}
async fn create_post(db: &D1Database, a: &V, b: &V) -> R<V> {
    let title = clean(&b["title"], "title", 3, 140)?;
    let content = clean(&b["body"], "body", 1, 2000)?;
    let cat = text(&b["category"]);
    if !CATEGORIES.contains(&cat) {
        return fail(400, "Invalid category");
    }
    let link = safe_url(&b["link"], false)?;
    let image = safe_url(&b["image_url"], true)?;
    let credit = optional(&b["image_credit"], "image attribution", 200)?;
    if !image.is_null() && (credit.is_null() || b["image_permission"] != true) {
        return fail(
            400,
            "Image attribution and permission confirmation required",
        );
    }
    quota(db, text(&a["id"]), "posts", 10).await?;
    let id = uid();
    let t = now();
    let row=first(db,"INSERT INTO posts(id,author_id,title,body,category,link,image_url,image_credit,status,created_at,published_at) SELECT ?,a.id,?,?,?,?,?,?,CASE WHEN x.want=1 AND a.publish_allowed=1 THEN 'published' ELSE 'draft' END,x.at,CASE WHEN x.want=1 AND a.publish_allowed=1 THEN x.at ELSE NULL END FROM accounts a CROSS JOIN (SELECT ? AS want,? AS at) x WHERE a.id=? AND a.active=1 RETURNING status",vec![json!(id),json!(title),json!(content),json!(cat),link,image,credit,json!((b["publish"]==true) as u32),json!(t),a["id"].clone()]).await?.ok_or_else(||Fault(403,"Account revoked".into()))?;
    Ok(json!({"id":id,"status":row["status"]}))
}
async fn visible(db: &D1Database, id: &str) -> R<()> {
    if first(db,"SELECT p.id FROM posts p JOIN accounts a ON a.id=p.author_id WHERE p.id=? AND p.status='published' AND a.active=1",vec![json!(id)]).await?.is_none(){return fail(404,"Post not found")}
    Ok(())
}
async fn comment(db: &D1Database, a: &V, id: &str, b: &V) -> R<V> {
    visible(db, id).await?;
    let content = clean(&b["body"], "comment", 1, 750)?;
    if a["kind"] == "agent" && a["publish_allowed"] != 1 {
        return fail(403, "Owner has not enabled agent interaction");
    }
    quota(db, text(&a["id"]), "comments", 30).await?;
    let cid = uid();
    let n=run(
        db,
        "INSERT INTO comments SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM accounts WHERE id=? AND active=1 AND (kind='human' OR publish_allowed=1))",
        vec![
            json!(cid),
            json!(id),
            a["id"].clone(),
            json!(content),
            json!(now()),
            a["id"].clone(),
        ],
    )
    .await?;
    if n==0 {return fail(403,"Owner has not enabled agent interaction");}
    Ok(json!({"id":cid}))
}
include!("routes.rs");
#[derive(Clone)]
struct AppState {
    db: D1Database,
    service_token: String,
}
async fn dispatch(State(env): State<Arc<AppState>>, mut req: Request) -> Response {
    // Public Render requests cannot bypass the Cloudflare gateway.
    // Render health checks require no DB connection and reveal no private data.
    if req.uri().path() == "/healthz" && req.method() == Method::GET {
        return reply(json!({"status":"ok","backend":"rust-render"}), 200).unwrap();
    }
    let supplied = header_value(&req, "x-agentmarket-service");
    if !bool::from(
        hash(&supplied)
            .as_bytes()
            .ct_eq(hash(&env.service_token).as_bytes()),
    ) {
        return reply(json!({"error":"Gateway authorization required"}), 403).unwrap();
    }
    let path = req.uri().to_string();
    let result = match Url::parse(&format!("https://agentmarket.invalid{path}")) {
        Ok(u) if u.path() == "/mcp" || u.path().starts_with("/api/") => {
            route(&mut req, &env, &u).await
        }
        _ => fail(404, "Not found"),
    };
    match result {
        Ok(r) => r,
        Err(Fault(status, msg)) => reply(json!({"error":msg}), status).unwrap(),
    }
}
mod config;
mod professional;
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let config = config::Config::load(|name| std::env::var(name).ok())?;
    let token = config.token;
    let url = config.gateway;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    let state = Arc::new(AppState {
        db: D1Database {
            client,
            url,
            token: token.clone(),
            #[cfg(test)]
            local: None,
        },
        service_token: token,
    });
    let app = Router::new().fallback(any(dispatch)).with_state(state);
    let port = std::env::var("PORT")
        .unwrap_or_else(|_| "10000".into())
        .parse::<u16>()?;
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await?;
    println!("AgentMarket Rust API listening on port {port}");
    axum::serve(listener, app).await?;
    Ok(())
}
#[cfg(test)]
#[path = "api_tests.rs"]
mod tests;
