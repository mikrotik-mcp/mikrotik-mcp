//! Geolocation is display-only and must never participate in relay admission.
use ipnet::IpNet;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    net::IpAddr,
    sync::{Condvar, LazyLock, Mutex},
    time::{Duration, Instant},
};
static RESERVED: LazyLock<Vec<IpNet>> = LazyLock::new(|| {
    "0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4 2001::/23 2001:db8::/32 2002::/16 3fff::/20".split_whitespace().map(|s|s.parse().unwrap()).collect()
});
pub fn geographic(ip: IpAddr) -> bool {
    let ip = ip.to_canonical();
    if let IpAddr::V6(v) = ip {
        if v.octets()[0] >> 5 != 1 {
            return false;
        }
    }
    !RESERVED.iter().any(|net| net.contains(&ip))
}
#[derive(Clone, Deserialize, Serialize)]
pub struct Location {
    pub ip: IpAddr,
    #[serde(default)]
    pub city: String,
    #[serde(default)]
    pub country: String,
    #[serde(default)]
    pub asn: Option<u32>,
}
fn place(s: String) -> String {
    let name = s.trim();
    if name.len() > 256 || name.chars().any(char::is_control) {
        String::new()
    } else {
        name.into()
    }
}
fn decode(ip: IpAddr, raw: &[u8]) -> Option<Location> {
    let value: Location = serde_json::from_slice(raw).ok()?;
    (value.ip.to_canonical() == ip).then(|| Location {
        ip,
        city: place(value.city),
        country: place(value.country),
        asn: value.asn.filter(|n| *n != 0),
    })
}
#[derive(Default)]
struct State {
    cache: HashMap<IpAddr, (Instant, Location)>,
    pending: HashSet<IpAddr>,
    reporters: HashMap<IpAddr, u8>,
    window: Option<Instant>,
}
pub struct Locations {
    client: ureq::Agent,
    state: Mutex<State>,
    ready: Condvar,
}
impl Default for Locations {
    fn default() -> Self {
        Self {
            client: ureq::Agent::config_builder()
                .max_redirects(0)
                .timeout_global(Some(Duration::from_secs(6)))
                .build()
                .into(),
            state: Mutex::default(),
            ready: Condvar::new(),
        }
    }
}
impl Locations {
    pub fn admit_report(&self, peer: IpAddr, reported: IpAddr) -> bool {
        let mut state = self.state.lock().unwrap();
        let now = Instant::now();
        if state.pending.contains(&reported)
            || state
                .cache
                .get(&reported)
                .is_some_and(|(expiry, _)| *expiry > now)
        {
            return true;
        }
        if state
            .window
            .is_none_or(|t| t.elapsed() >= Duration::from_secs(60))
        {
            state.reporters.clear();
            state.window = Some(now);
        }
        if !state.reporters.contains_key(&peer) && state.reporters.len() >= 256 {
            return false;
        }
        let n = state.reporters.entry(peer).or_default();
        if *n >= 6 {
            return false;
        }
        *n += 1;
        true
    }
    pub fn lookup(&self, ip: IpAddr) -> Location {
        let ip = ip.to_canonical();
        let fallback = Location {
            ip,
            city: String::new(),
            country: String::new(),
            asn: None,
        };
        if !geographic(ip) {
            return fallback;
        }
        let mut state = self.state.lock().unwrap();
        if state.pending.contains(&ip) {
            let (s, timeout) = self
                .ready
                .wait_timeout_while(state, Duration::from_secs(6), |s| s.pending.contains(&ip))
                .unwrap();
            state = s;
            if timeout.timed_out() {
                return fallback;
            }
        }
        if let Some((expiry, result)) = state.cache.get(&ip) {
            if *expiry > Instant::now() {
                return result.clone();
            }
        }
        if state.pending.len() >= 4 {
            return fallback;
        }
        state.pending.insert(ip);
        drop(state);
        let fetched = self
            .client
            .get(format!("https://ipu.revue.ir/{ip}/json"))
            .header("accept", "application/json")
            .header("accept-language", "en")
            .call()
            .ok()
            .filter(|r| r.status() == 200)
            .and_then(|mut response| {
                response
                    .body_mut()
                    .with_config()
                    .limit(16 << 10)
                    .read_to_vec()
                    .ok()
            })
            .and_then(|raw| decode(ip, &raw));
        let ttl = match &fetched {
            None => 2,
            Some(loc) if loc.city.is_empty() && loc.country.is_empty() => 60,
            _ => 1800,
        };
        let result = fetched.unwrap_or(fallback);
        let mut state = self.state.lock().unwrap();
        state.pending.remove(&ip);
        if state.cache.len() >= 256 && !state.cache.contains_key(&ip) {
            if let Some(oldest) = state
                .cache
                .iter()
                .min_by_key(|(_, entry)| entry.0)
                .map(|(key, _)| *key)
            {
                state.cache.remove(&oldest);
            }
        }
        state.cache.insert(
            ip,
            (Instant::now() + Duration::from_secs(ttl), result.clone()),
        );
        self.ready.notify_all();
        result
    }
}
#[test]
fn rejects_reserved_and_mismatched_response() {
    for ip in [
        "127.0.0.1",
        "198.18.0.1",
        "2001:db8::1",
        "::ffff:10.1.1.1",
        "fe80::1",
    ] {
        assert!(!geographic(ip.parse().unwrap()));
    }
    let ip = "1.1.1.1".parse().unwrap();
    assert!(geographic(ip));
    assert_eq!(
        decode(ip, br#"{"ip":"1.1.1.1","asn":13335}"#).unwrap().asn,
        Some(13335)
    );
    assert!(decode(ip, br#"{"ip":"8.8.8.8"}"#).is_none());
    assert_eq!(
        decode(ip, br#"{"ip":"1.1.1.1","city":" Example "}"#)
            .unwrap()
            .city,
        "Example"
    );
}
