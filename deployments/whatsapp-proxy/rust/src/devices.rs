//! Account-scoped device rows. Only the coarse browser and platform are retained.
use crate::{leases::Leases, sessions::BrowserStore};
use chrono::{DateTime, Utc};
use std::{cmp::Reverse, collections::VecDeque, io, net::IpAddr, time::SystemTime};

pub fn browser_label(ua: &str) -> String {
    let ua = &ua[..ua.floor_char_boundary(1024.min(ua.len()))];
    let browser = [
        ("Edge", &["Edg/", "EdgA/", "EdgiOS/"][..]),
        ("Samsung Internet", &["SamsungBrowser/"]),
        ("Opera", &["OPR/", "Opera/"]),
        ("Firefox", &["Firefox/", "FxiOS/"]),
        ("Chrome", &["Chrome/", "CriOS/"]),
    ]
    .into_iter()
    .find(|(_, signatures)| signatures.iter().any(|s| ua.contains(s)))
    .map(|(name, _)| name)
    .unwrap_or(if ua.contains("Safari/") && ua.contains("Version/") {
        "Safari"
    } else {
        "Browser"
    });
    let platform = if ua.contains("iPhone") || ua.contains("iPod") {
        Some("iOS")
    } else if ua.contains("iPad") || ua.contains("Macintosh") && ua.contains("Mobile/") {
        Some("iPadOS")
    } else {
        [
            ("Android", "Android"),
            ("CrOS", "ChromeOS"),
            ("Windows", "Windows"),
            ("Macintosh", "macOS"),
            ("Linux", "Linux"),
        ]
        .into_iter()
        .find(|(s, _)| ua.contains(s))
        .map(|(_, v)| v)
    };
    platform.map_or_else(|| browser.to_string(), |os| format!("{browser} on {os}"))
}
#[derive(Clone)]
pub struct TemporaryDevice {
    pub user: String,
    pub policy: String,
    pub form_id: String,
    pub peer: IpAddr,
    pub expires: SystemTime,
    pub since: SystemTime,
    pub label: String,
}
pub struct Device {
    pub label: String,
    pub since: Option<DateTime<Utc>>,
    pub end: DateTime<Utc>,
    pub current: bool,
    pub remembered: bool,
    pub active: bool,
}
#[derive(Default)]
pub struct Devices {
    temporary: VecDeque<TemporaryDevice>,
}
impl Devices {
    pub fn replace(&mut self, user: &str, form: &str) {
        self.temporary
            .retain(|d| d.user != user || d.form_id != form);
    }
    pub fn observe(&mut self, d: TemporaryDevice) {
        self.replace(&d.user, &d.form_id);
        if self.temporary.iter().filter(|e| e.user == d.user).count() >= 16 {
            if let Some(i) = self.temporary.iter().position(|e| e.user == d.user) {
                self.temporary.remove(i);
            }
        }
        if self.temporary.len() >= 1024 {
            self.temporary.pop_front();
        }
        self.temporary.push_back(d);
    }
    pub fn prune(&mut self, leases: &Leases, now: SystemTime) {
        self.temporary.retain(|d| {
            d.expires > now
                && leases
                    .expires(d.peer, &d.user, "")
                    .is_some_and(|end| end > now)
        });
    }
    pub fn list(
        &self,
        store: &mut BrowserStore,
        leases: &Leases,
        scope: &DeviceScope<'_>,
        peer_for: impl Fn(&str) -> Option<IpAddr>,
        now: SystemTime,
    ) -> io::Result<Vec<Device>> {
        let mut rows = Vec::new();
        for (id, b) in store.records()? {
            if b.username != scope.user
                || b.policy != scope.policy
                || b.expires <= DateTime::from(now)
            {
                continue;
            }
            let current = id == scope.session;
            let label = if !b.device.is_empty() {
                b.device.clone()
            } else if current && browser_label(scope.user_agent) != "Browser" {
                browser_label(scope.user_agent)
            } else {
                "Previously saved browser".into()
            };
            let active = peer_for(id)
                .and_then(|ip| leases.expires(ip, scope.user, id))
                .is_some_and(|end| end > now);
            rows.push(Device {
                label,
                since: b.signed_in_at,
                end: b.expires,
                current,
                remembered: true,
                active,
            });
        }
        for d in self
            .temporary
            .iter()
            .filter(|d| d.user == scope.user && d.policy == scope.policy && d.expires > now)
        {
            if let Some(end) = leases.expires(d.peer, &d.user, "").filter(|e| *e > now) {
                rows.push(Device {
                    label: d.label.clone(),
                    since: Some(d.since.into()),
                    end: end.min(d.expires).into(),
                    current: d.form_id == scope.form,
                    remembered: false,
                    active: true,
                });
            }
        }
        rows.sort_by(|a, b| {
            (
                Reverse(a.current),
                Reverse(a.since),
                Reverse(a.end),
                &a.label,
            )
                .cmp(&(
                    Reverse(b.current),
                    Reverse(b.since),
                    Reverse(b.end),
                    &b.label,
                ))
        });
        let mut saved = 0;
        rows.retain(|d| {
            if d.remembered {
                saved += 1;
                saved <= 16
            } else {
                true
            }
        });
        Ok(rows)
    }
}
pub struct DeviceScope<'a> {
    pub user: &'a str,
    pub policy: &'a str,
    pub session: &'a str,
    pub form: &'a str,
    pub user_agent: &'a str,
}

#[test]
fn user_agent_discards_versions_and_model() {
    assert_eq!(
        browser_label("Android X Phone Chrome/137 SamsungBrowser/4"),
        "Samsung Internet on Android"
    );
    assert_eq!(
        browser_label("Macintosh Mobile/ Version/17 Safari/"),
        "Safari on iPadOS"
    );
    assert_eq!(
        browser_label("iPhone CriOS/ Firefox/ EdgiOS/"),
        "Edge on iOS"
    );
}
