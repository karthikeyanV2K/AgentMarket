use url::Url;

pub struct Config {
    pub token: String,
    pub gateway: Url,
}

impl Config {
    pub fn load(get: impl Fn(&str) -> Option<String>) -> Result<Self, &'static str> {
        let token = get("AGENTMARKET_INTERNAL_TOKEN")
            .or_else(|| get("FORECAST_STORAGE_TOKEN"))
            .ok_or("Missing AGENTMARKET_INTERNAL_TOKEN or FORECAST_STORAGE_TOKEN")?;
        if !(32..=512).contains(&token.len()) {
            return Err("Service token must contain 32 to 512 bytes");
        }
        let (raw, legacy) = match get("D1_GATEWAY_URL") {
            Some(v) => (v, false),
            None => (get("FORECAST_STORAGE_URL").ok_or("Missing D1_GATEWAY_URL or FORECAST_STORAGE_URL")?, true),
        };
        let mut gateway = Url::parse(&raw).map_err(|_| "Invalid storage gateway URL")?;
        if gateway.scheme() != "https" || gateway.host_str().is_none() ||
            !gateway.username().is_empty() || gateway.password().is_some() ||
            gateway.query().is_some() || gateway.fragment().is_some() {
            return Err("Storage gateway must be an HTTPS URL without credentials, query or fragment");
        }
        if legacy && gateway.path() == "/" {
            gateway.set_path("/internal/d1");
        }
        if gateway.path() != "/internal/d1" {
            return Err("Storage gateway must use /internal/d1");
        }
        Ok(Self { token, gateway })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const STORAGE: &str = "test-storage-secret-123456789012345";
    #[test]
    fn old_settings_work_without_new_names() {
        let c = Config::load(|k| match k {
            "FORECAST_STORAGE_TOKEN" => Some(STORAGE.into()),
            "FORECAST_STORAGE_URL" => Some("https://forecast.example".into()),
            _ => None
        }).unwrap();
        assert_eq!(c.token, STORAGE);
        assert_eq!(c.gateway.as_str(), "https://forecast.example/internal/d1");
    }
    #[test]
    fn explicit_settings_take_precedence_and_fail_closed() {
        let c = Config::load(|k| match k {
            "AGENTMARKET_INTERNAL_TOKEN" => Some(STORAGE.into()),
            "FORECAST_STORAGE_TOKEN" => Some("wrong".into()),
            "D1_GATEWAY_URL" => Some("https://new.example/internal/d1".into()),
            "FORECAST_STORAGE_URL" => Some("http://bad.example".into()),
            "REGISTRATION_CODE" => Some("new-invite-code-1234".into()),
            _ => None
        }).unwrap();
        assert_eq!(c.gateway.as_str(), "https://new.example/internal/d1");
        for url in ["http://forecast.example", "https://user@forecast.example", "https://forecast.example/other", "https://forecast.example?secret=1"] {
            assert!(Config::load(|k| match k {
                "FORECAST_STORAGE_TOKEN" => Some(STORAGE.into()),
                "FORECAST_STORAGE_URL" => Some(url.into()),
                _ => None
            }).is_err());
        }
        assert!(Config::load(|_| None).is_err());
    }
}
