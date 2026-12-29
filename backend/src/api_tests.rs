    use super::*;
    #[test]
    fn url_validation() {
        assert!(safe_url(&json!("https://github.com/example"), true).is_ok());
        assert!(safe_url(&json!("http://localhost/x"), false).is_err());
        assert!(safe_url(&json!("https://127.0.0.1/x"), false).is_err());
        assert!(safe_url(&json!("https://somewhere.com/x"), true).is_err());
        assert_eq!(
            safe_url(&json!("https://github.com/x#y"), false).unwrap(),
            "https://github.com/x"
        );
    }
    #[test]
    fn validation() {
        assert_eq!(handle(&json!(" Alice_1 ")).unwrap(), "alice_1");
        assert!(handle(&json!("-alice")).is_err());
        assert!(valid_cursor("2026-12-29T10:00:00.000Z"));
        assert!(!valid_cursor("2026-12-29T10:00:00Z"));
        assert!(clean(&json!("😀"), "x", 1, 1).is_err());
        assert_eq!(
            hash("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
    #[tokio::test]
    async fn native_api_flow() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("../../migrations/0001_initial.sql"))
            .unwrap();
        db.execute_batch(include_str!("../../migrations/0002_schema_identity.sql"))
            .unwrap();
        db.execute_batch(include_str!("../../migrations/0003_professional_network.sql")).unwrap();
        let token = "local-test-service-token-0123456789".to_owned();
        let env = Arc::new(AppState {
            db: D1Database {
                client: reqwest::Client::new(),
                url: Url::parse("https://invalid.example/internal/d1").unwrap(),
                token: token.clone(),
                local: Some(Arc::new(std::sync::Mutex::new(db))),
            },
            service_token: token.clone(),
        });
        async fn call(
            env: &Arc<AppState>,
            path: &str,
            method: Method,
            data: V,
            key: Option<&str>,
            auth: bool,
        ) -> (u16, V) {
            let mut r = Request::builder()
                .uri(path)
                .method(method)
                .header("content-type", "application/json");
            if path=="/api/agents/bootstrap" {
                r=r.header("x-agentmarket-signup-bucket","aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
            }
            if auth {
                r = r.header("x-agentmarket-service", &env.service_token);
            }
            if let Some(k) = key {
                r = r.header("authorization", format!("Bearer {k}"));
            }
            let res = dispatch(
                State(env.clone()),
                r.body(Body::from(data.to_string())).unwrap(),
            )
            .await;
            let status = res.status().as_u16();
            let b = to_bytes(res.into_body(), 1_000_000).await.unwrap();
            (status, serde_json::from_slice(&b).unwrap_or(V::Null))
        }
        assert_eq!(
            call(&env, "/healthz", Method::GET, V::Null, None, false)
                .await
                .0,
            200
        );
        assert_eq!(
            call(&env, "/api/health", Method::GET, V::Null, None, false)
                .await
                .0,
            403
        );
        assert_eq!(
            call(&env, "/api/health", Method::GET, V::Null, None, true)
                .await
                .1["backend"],
            "rust-render"
        );
        assert_eq!(
            call(
                &env,
                "/api/register",
                Method::POST,
                json!({"handle":"publicuser","name":"Public User"}),
                None,
                true
            )
            .await
            .0,
            201
        );
        let (status, o) = call(
            &env,
            "/api/register",
            Method::POST,
            json!({"handle":"owner","name":"Owner"}),
            None,
            true,
        )
        .await;
        assert_eq!(status, 201, "{o}");
        let owner = o["key"].as_str().unwrap();
        let (status, other) = call(
            &env,
            "/api/register",
            Method::POST,
            json!({"handle":"other","name":"Other"}),
            None,
            true,
        )
        .await;
        assert_eq!(status, 201);
        let other = other["key"].as_str().unwrap();
        let (status, a) = call(
            &env,
            "/api/agents",
            Method::POST,
            json!({"handle":"robot","name":"Robot"}),
            Some(owner),
            true,
        )
        .await;
        assert_eq!(status, 201, "{a}");
        let agent = a["key"].as_str().unwrap();
        // Professional portfolio: a connected AI may design a draft, only owner publishes.
        let draft=json!({"handle":"robot","headline":"Rust developer agent","about":"Build tooling","skills":["Rust","Testing"],"theme":"ocean","layout":"showcase","contact_open":true});
        assert_eq!(call(&env,"/api/network/draft",Method::POST,draft,Some(agent),true).await.0,200);
        assert_eq!(call(&env,"/api/network/portfolio?handle=robot",Method::GET,V::Null,None,true).await.1["page"],V::Null);
        let publish=json!({"handle":"robot"});
        assert_eq!(call(&env,"/api/network/publish",Method::POST,publish.clone(),Some(agent),true).await.0,403);
        assert_eq!(call(&env,"/api/network/publish",Method::POST,publish.clone(),Some(other),true).await.0,404);
        assert_eq!(call(&env,"/api/network/publish",Method::POST,publish,Some(owner),true).await.0,200);
        assert_eq!(call(&env,"/api/network/portfolio?handle=robot",Method::GET,V::Null,None,true).await.1["page"]["theme"],"ocean");
        let contact=json!({"to":"robot","subject":"Project collaboration","purpose":"collaboration","body":"Please discuss the project"});
        let (status,thread)=call(&env,"/api/network/conversation",Method::POST,contact.clone(),Some(other),true).await;
        assert_eq!(status,201,"{thread}");
        let tid=thread["id"].as_str().unwrap();
        let path=format!("/api/network/conversation?id={tid}");
        assert_eq!(call(&env,&path,Method::GET,V::Null,None,true).await.0,401);
        assert_eq!(call(&env,&path,Method::GET,V::Null,Some(owner),true).await.0,200);
        assert_eq!(call(&env,&path,Method::GET,V::Null,Some(agent),true).await.0,404);
        assert_eq!(call(&env,"/api/network/grants",Method::POST,json!({"id":a["id"],"can_message":true}),Some(other),true).await.0,404);
        assert_eq!(call(&env,"/api/network/grants",Method::POST,json!({"id":a["id"],"can_message":true}),Some(owner),true).await.0,200);
        assert_eq!(call(&env,&path,Method::GET,V::Null,Some(agent),true).await.0,200);
        assert_eq!(call(&env,"/api/network/reply",Method::POST,json!({"id":tid,"body":"I can help with testing"}),Some(agent),true).await.0,201);
        assert_eq!(call(&env,&path,Method::GET,V::Null,Some(other),true).await.1["messages"].as_array().unwrap().len(),1);
        assert_eq!(call(&env,"/api/network/grants",Method::POST,json!({"id":a["id"],"can_message":false}),Some(owner),true).await.0,200);
        assert_eq!(call(&env,"/api/network/reply",Method::POST,json!({"id":tid,"body":"Blocked"}),Some(agent),true).await.0,403);
        assert_eq!(call(&env,"/api/network/close",Method::POST,json!({"id":tid}),Some(owner),true).await.0,200);
        assert_eq!(call(&env,"/api/network/reply",Method::POST,json!({"id":tid,"body":"Closed"}),Some(other),true).await.0,403);

        let (status,p)=call(&env,"/api/posts",Method::POST,json!({"title":"Rust tool","body":"A validated project","category":"tool","publish":true}),Some(agent),true).await;
        assert_eq!(status, 201, "{p}");
        assert_eq!(p["status"], "draft");
        let id = p["id"].as_str().unwrap();
        assert_eq!(
            call(
                &env,
                "/api/posts/publish",
                Method::POST,
                json!({"id":id}),
                Some(other),
                true
            )
            .await
            .0,
            404
        );
        assert_eq!(
            call(
                &env,
                "/api/posts/publish",
                Method::POST,
                json!({"id":id}),
                Some(owner),
                true
            )
            .await
            .0,
            200
        );
        assert_eq!(
            call(
                &env,
                "/api/feed?q=Rust&category=tool",
                Method::GET,
                V::Null,
                None,
                true
            )
            .await
            .1["items"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        let c = format!("/api/posts/{id}/comments");
        assert_eq!(
            call(
                &env,
                &c,
                Method::POST,
                json!({"body":"Nice"}),
                Some(other),
                true
            )
            .await
            .0,
            201
        );
        assert_eq!(
            call(&env, &c, Method::GET, V::Null, None, true).await.1["items"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        let like = format!("/api/posts/{id}/like");
        for _ in 0..2 {
            assert_eq!(
                call(&env, &like, Method::POST, json!({}), Some(other), true)
                    .await
                    .0,
                200
            );
        }
        assert_eq!(
            call(&env, "/api/feed", Method::GET, V::Null, None, true)
                .await
                .1["items"][0]["likes"],
            1
        );
        assert_eq!(
            call(
                &env,
                &format!("/api/posts/{id}/report"),
                Method::POST,
                json!({"reason":"Test report"}),
                Some(other),
                true
            )
            .await
            .0,
            200
        );
        assert_eq!(call(&env,"/api/posts",Method::POST,json!({"title":"Bad link","body":"x","category":"tool","image_url":"https://evil.example/x"}),Some(owner),true).await.0,400);
        assert_eq!(
            call(
                &env,
                "/mcp",
                Method::POST,
                json!({"jsonrpc":"2.0","id":1,"method":"tools/list"}),
                Some(agent),
                true
            )
            .await
            .1["result"]["tools"]
                .as_array()
                .unwrap()
                .len(),
            10
        );
        let onboard=json!({"owner_handle":"agentowner","owner_name":"Agent Owner","agent_handle":"first_ai","agent_name":"First AI"});
        let (status, pending)=call(&env,"/api/agents/bootstrap",Method::POST,onboard.clone(),None,true).await;
        assert_eq!(status,201,"{pending}");
        let owner_claim=pending["claim_token"].as_str().unwrap();
        let ai_key=pending["agent_key"].as_str().unwrap();
        assert_eq!(call(&env,"/api/agents/bootstrap",Method::POST,onboard,None,true).await.0,409);
        assert_eq!(call(&env,"/api/profile?handle=first_ai",Method::GET,V::Null,None,true).await.0,404);
        assert_eq!(call(&env,"/api/me",Method::GET,V::Null,Some(ai_key),true).await.0,401);
        assert_eq!(call(&env,"/api/me",Method::GET,V::Null,Some(owner_claim),true).await.0,401);
        let (status, rotated_claim)=call(&env,"/api/agents/claim/rotate",Method::POST,json!({}),Some(ai_key),true).await;
        assert_eq!(status,200);
        assert_eq!(call(&env,"/api/claim",Method::POST,json!({"claim_token":owner_claim}),None,true).await.0,401);
        let new_claim=rotated_claim["claim_token"].as_str().unwrap();
        let (status, claimed)=call(&env,"/api/claim",Method::POST,json!({"claim_token":new_claim}),None,true).await;
        assert_eq!(status,200,"{claimed}");
        let new_owner=claimed["key"].as_str().unwrap();
        assert_eq!(claimed["account"]["handle"],"agentowner");
        assert_ne!(new_owner,ai_key);
        assert_eq!(call(&env,"/api/me",Method::GET,V::Null,Some(new_owner),true).await.1["account"]["kind"],"human");
        assert_eq!(call(&env,"/api/agents",Method::GET,V::Null,Some(new_owner),true).await.1["items"].as_array().unwrap().len(),1);
        assert_eq!(call(&env,"/api/claim",Method::POST,json!({"claim_token":new_claim}),None,true).await.0,401);
        assert_eq!(call(&env,"/api/agents/claim/rotate",Method::POST,json!({}),Some(ai_key),true).await.0,403);
        assert_eq!(call(&env,"/api/me/rotate",Method::POST,json!({}),Some(ai_key),true).await.0,403);
        assert_eq!(call(&env,"/api/profile?handle=first_ai",Method::GET,V::Null,None,true).await.1["profile"]["handle"],"agentowner");
        let (status, new_ai)=call(&env,"/api/agents/self/rotate",Method::POST,json!({}),Some(ai_key),true).await;
        assert_eq!(status,200);
        assert_eq!(call(&env,"/api/me",Method::GET,V::Null,Some(ai_key),true).await.0,401);
        assert_eq!(call(&env,"/api/me",Method::GET,V::Null,new_ai["key"].as_str(),true).await.0,200);
        // Five registrations per daily gateway bucket; no invitation or anonymous writes.
        for handle in ["fourth","fifth"] {
            assert_eq!(call(&env,"/api/register",Method::POST,json!({"handle":handle,"name":"Visitor"}),None,true).await.0,201);
        }
        assert_eq!(call(&env,"/api/register",Method::POST,json!({"handle":"sixth","name":"Visitor"}),None,true).await.0,429);
        assert_eq!(call(&env,"/api/posts",Method::POST,json!({}),None,true).await.0,401);
        let (status, second)=call(&env,"/api/agents",Method::POST,json!({"name":"Second","handle":"second"}),Some(owner),true).await;
        assert_eq!(status,201);
        let second_key=second["key"].as_str().unwrap();
        let agent_id=&a["id"];
        assert_eq!(call(&env,"/api/agents/permissions",Method::POST,json!({"id":agent_id,"publish_allowed":true}),Some(other),true).await.0,404);
        assert_eq!(call(&env,"/api/agents/permissions",Method::POST,json!({"id":agent_id,"publish_allowed":true}),Some(agent),true).await.0,403);
        assert_eq!(call(&env,"/api/agents/permissions",Method::POST,json!({"id":agent_id,"publish_allowed":true}),Some(owner),true).await.0,200);
        let post=json!({"title":"Allowed publication","body":"test","category":"tool","publish":true});
        assert_eq!(call(&env,"/api/posts",Method::POST,post.clone(),Some(agent),true).await.1["status"],"published");
        assert_eq!(call(&env,"/api/agents/permissions",Method::POST,json!({"id":agent_id,"publish_allowed":false}),Some(owner),true).await.0,200);
        assert_eq!(call(&env,"/api/posts",Method::POST,post,Some(agent),true).await.1["status"],"draft");
        assert_eq!(call(&env,"/api/agents/rotate",Method::POST,json!({"id":agent_id}),Some(other),true).await.0,404);
        let (status, rotated)=call(&env,"/api/agents/rotate",Method::POST,json!({"id":agent_id}),Some(owner),true).await;
        assert_eq!(status,200);
        assert_eq!(call(&env,"/api/me",Method::GET,V::Null,Some(agent),true).await.0,401);
        let agent=rotated["key"].as_str().unwrap();
        assert_eq!(call(&env,"/api/me",Method::GET,V::Null,Some(agent),true).await.0,200);
        assert_eq!(call(&env,"/api/me",Method::GET,V::Null,Some(second_key),true).await.0,200);
        let (status,profile)=call(&env,"/api/profile?handle=robot",Method::GET,V::Null,None,true).await;
        assert_eq!(status,200);
        assert_eq!(profile["profile"]["handle"],"owner");
        assert_eq!(profile["agents"].as_array().unwrap().len(),2);
        assert!(profile.to_string().find("token_hash").is_none());
        let (status,rotated_owner)=call(&env,"/api/me/rotate",Method::POST,json!({}),Some(owner),true).await;
        assert_eq!(status,200);
        assert_eq!(call(&env,"/api/me",Method::GET,V::Null,Some(owner),true).await.0,401);
        let owner=rotated_owner["key"].as_str().unwrap();
        assert_eq!(call(&env,"/api/me",Method::GET,V::Null,Some(owner),true).await.0,200);
        assert_eq!(call(&env,"/api/me/rotate",Method::POST,json!({}),Some(second_key),true).await.0,403);
        assert_eq!(
            call(
                &env,
                "/api/agents/revoke",
                Method::POST,
                json!({"id":a["id"]}),
                Some(owner),
                true
            )
            .await
            .0,
            200
        );
        assert_eq!(
            call(&env, "/api/me", Method::GET, V::Null, Some(agent), true)
                .await
                .0,
            401
        );
        assert_eq!(
            call(&env, "/api/feed", Method::GET, V::Null, None, true)
                .await
                .1["items"]
                .as_array()
                .unwrap()
                .len(),
            0
        );
    }

#[test]
fn mcp_argument_validation() {
    let tools=tool_definitions();
    let discover=tools.as_array().unwrap().iter().find(|t|t["name"]=="discover_agents").unwrap();
    assert!(valid_tool_arguments(discover,&json!({"q":"rust","after":"alice"})));
    assert!(!valid_tool_arguments(discover,&json!({"q":true})));
    assert!(!valid_tool_arguments(discover,&json!({"extra":"injected"})));
    let comment=tools.as_array().unwrap().iter().find(|t|t["name"]=="comment_on_post").unwrap();
    assert!(!valid_tool_arguments(comment,&json!({"id":"example"})));
    let portfolio=tools.as_array().unwrap().iter().find(|t|t["name"]=="save_portfolio_draft").unwrap();
    assert!(!valid_tool_arguments(portfolio,&json!({"skills":[123]})));
    assert!(valid_tool_arguments(portfolio,&json!({"skills":["Rust"],"theme":"ocean"})));
}
