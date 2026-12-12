//! Each browser owns a separate grant. An IP may have multiple authorized accounts.
use crate::sessions::{digest, owns_resource, policy_stamp};
use std::{
    collections::HashMap,
    net::IpAddr,
    path::{Path, PathBuf},
    time::SystemTime,
};

#[derive(Clone)]
struct Owner {
    end: SystemTime,
    resource: Option<String>,
}
impl Owner {
    fn valid(&self, dir: &Path, user_key: &str, now: SystemTime) -> bool {
        self.end > now
            && self
                .resource
                .as_ref()
                .is_none_or(|id| owns_resource(dir, id, user_key))
    }
}
#[derive(Clone)]
struct Grant {
    user: String,
    generation: String,
    owners: HashMap<String, Owner>,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Attribution {
    Shared,
    Account(String),
}

#[derive(Clone)]
pub struct Leases {
    public_relay: bool,
    dir: PathBuf,
    peers: HashMap<IpAddr, HashMap<String, Grant>>,
}
impl Leases {
    pub fn new(policy: &Path) -> Self {
        Self {
            dir: policy.into(),
            public_relay: false,
            peers: HashMap::new(),
        }
    }
    pub fn with_public_relay(mut self, enabled: bool) -> Self {
        self.public_relay = enabled;
        self
    }
    pub fn is_public(&self) -> bool {
        self.public_relay
    }
    fn remove_owner(&mut self, ip: IpAddr, key: &str, owner: &str) {
        if let Some(users) = self.peers.get_mut(&ip) {
            if let Some(grant) = users.get_mut(key) {
                grant.owners.remove(owner);
                if grant.owners.is_empty() {
                    users.remove(key);
                }
            }
            if users.is_empty() {
                self.peers.remove(&ip);
            }
        }
    }
    pub fn release(&mut self, ip: IpAddr, user: &str, owner: &str) {
        self.remove_owner(ip.to_canonical(), &digest(user), owner);
    }
    pub fn revoke(&mut self, key: &str) {
        self.peers.retain(|_, users| {
            users.remove(key);
            !users.is_empty()
        });
    }
    pub fn sweep(&mut self, now: SystemTime) {
        self.peers.retain(|_, users| {
            users.retain(|key, g| {
                g.owners.retain(|_, owner| owner.valid(&self.dir, key, now));
                !g.owners.is_empty() && policy_stamp(&self.dir, key).as_ref() == Some(&g.generation)
            });
            !users.is_empty()
        });
    }
    pub fn retains(&self, ip: IpAddr, attribution: &Attribution) -> bool {
        if self.public_relay {
            return matches!(attribution, Attribution::Shared);
        }
        self.peers
            .get(&ip.to_canonical())
            .is_some_and(|users| match attribution {
                Attribution::Shared => !users.is_empty(),
                Attribution::Account(user) => users.contains_key(&digest(user)),
            })
    }
    /// One row per live network, even when several browsers share the address.
    pub fn authorized_ips(&self, user: &str, now: SystemTime) -> Vec<IpAddr> {
        let key = digest(user);
        let Some(stamp) = policy_stamp(&self.dir, &key) else {
            return Vec::new();
        };
        let mut ips: Vec<_> = self
            .peers
            .iter()
            .filter_map(|(ip, users)| {
                let grant = users.get(&key)?;
                (grant.generation == stamp
                    && grant
                        .owners
                        .values()
                        .any(|owner| owner.valid(&self.dir, &key, now)))
                .then_some(*ip)
            })
            .collect();
        ips.sort_unstable();
        ips
    }
    pub fn expires(&self, ip: IpAddr, user: &str, owner: &str) -> Option<SystemTime> {
        self.peers
            .get(&ip.to_canonical())?
            .get(&digest(user))?
            .owners
            .get(owner)
            .map(|lease| lease.end)
    }
    pub fn attribution(&mut self, ip: IpAddr, now: SystemTime) -> Option<Attribution> {
        if self.public_relay {
            return Some(Attribution::Shared);
        }
        let users = self.peers.get_mut(&ip.to_canonical())?;
        users.retain(|key, g| {
            g.owners.retain(|_, owner| owner.valid(&self.dir, key, now));
            !g.owners.is_empty() && policy_stamp(&self.dir, key).as_ref() == Some(&g.generation)
        });
        match users.len() {
            0 => {
                self.peers.remove(&ip.to_canonical());
                None
            }
            1 => Some(Attribution::Account(users.values().next()?.user.clone())),
            _ => Some(Attribution::Shared),
        }
    }
    /// Validate the destination before releasing the browser's previous grant.
    pub fn transfer(
        &mut self,
        ip: IpAddr,
        user: &str,
        owner: &str,
        generation: &str,
        end: SystemTime,
        previous: Option<(IpAddr, &str, &str)>,
    ) -> bool {
        self.transfer_resource(ip, user, owner, generation, end, previous, None)
    }
    /// Transfer a lease with explicit parameters.
    #[allow(clippy::too_many_arguments)]
    pub fn transfer_resource(
        &mut self,
        ip: IpAddr,
        user: &str,
        owner: &str,
        generation: &str,
        end: SystemTime,
        previous: Option<(IpAddr, &str, &str)>,
        resource: Option<&str>,
    ) -> bool {
        let ip = ip.to_canonical();
        let key = digest(user);
        if resource.is_some_and(|id| !owns_resource(&self.dir, id, &key)) {
            return false;
        }
        if policy_stamp(&self.dir, &key).as_deref() != Some(generation) {
            return false;
        }
        let fits = match self.peers.get(&ip) {
            None => self.peers.len() < 1024,
            Some(users) => users.contains_key(&key) || users.len() < 64,
        };
        if !fits {
            let Some((old_ip, old_user, old_owner)) = previous else {
                return false;
            };
            let old_ip = old_ip.to_canonical();
            let Some(users) = self.peers.get(&old_ip) else {
                return false;
            };
            let Some(old) = users.get(&digest(old_user)) else {
                return false;
            };
            if old.owners.len() != 1
                || !old.owners.contains_key(old_owner)
                || !(old_ip == ip && old_user != user
                    || !self.peers.contains_key(&ip) && users.len() == 1)
            {
                return false;
            }
        }
        if let Some((old_ip, old_user, old_owner)) = previous {
            self.release(old_ip, old_user, old_owner);
        }
        // An issued WhatsApp grant authorizes one network at a time, even across browsers.
        if let Some(resource_id) = resource {
            self.peers.retain(|other_ip, users| {
                if *other_ip != ip {
                    if let Some(grant) = users.get_mut(&key) {
                        grant
                            .owners
                            .retain(|_, lease| lease.resource.as_deref() != Some(resource_id));
                        if grant.owners.is_empty() {
                            users.remove(&key);
                        }
                    }
                }
                !users.is_empty()
            });
        }
        let users = self.peers.entry(ip).or_default();
        let grant = users.entry(key).or_insert_with(|| Grant {
            user: user.into(),
            generation: generation.into(),
            owners: HashMap::new(),
        });
        if grant.generation != generation {
            grant.owners.clear();
            grant.generation = generation.into();
        }
        grant.owners.insert(
            owner.into(),
            Owner {
                end,
                resource: resource.map(str::to_owned),
            },
        );
        true
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, time::Duration};
    #[test]
    fn public_relay_accepts_roaming_without_account_attribution() {
        let mut leases = Leases::new(Path::new("."));
        let now = SystemTime::now();
        let ip = "192.0.2.1".parse().unwrap();
        assert_eq!(leases.attribution(ip, now), None);
        let mut public = leases.with_public_relay(true);
        for peer in [ip, "198.51.100.2".parse().unwrap()] {
            assert_eq!(public.attribution(peer, now), Some(Attribution::Shared));
            public.sweep(now);
            assert!(public.retains(peer, &Attribution::Shared));
            assert!(!public.retains(peer, &Attribution::Account("alice".into())));
        }
    }

    #[test]
    fn individual_resources_authorize_one_network_and_revoke_independently() {
        let dir = std::env::temp_dir().join(crate::sessions::random_token::<16>().unwrap());
        fs::create_dir(&dir).unwrap();
        let user = "alice";
        let key = digest(user);
        fs::write(dir.join("policy-v1"), "").unwrap();
        fs::write(dir.join(format!("allow-{key}")), "").unwrap();
        let stamp = policy_stamp(&dir, &key).unwrap();
        let a = "10000000-0000-4000-8000-000000000001";
        let b = "10000000-0000-4000-8000-000000000002";
        let path = |id| dir.join(format!("resource-{id}"));
        let mut leases = Leases::new(&dir);
        let ips: Vec<IpAddr> = ["192.0.2.1", "192.0.2.2", "192.0.2.3"]
            .map(|v| v.parse().unwrap())
            .into();
        let now = SystemTime::now();
        let end = now + Duration::from_secs(60);
        fs::write(path(a), digest("bob")).unwrap();
        assert!(!leases.transfer_resource(ips[0], user, "desktop", &stamp, end, None, Some(a)));
        fs::write(path(a), &key).unwrap();
        fs::write(path(b), &key).unwrap();
        assert!(leases.transfer_resource(ips[0], user, "desktop", &stamp, end, None, Some(a)));
        assert!(leases.transfer_resource(ips[1], user, "phone", &stamp, end, None, Some(b)));
        assert!(leases.transfer_resource(ips[2], user, "replacement", &stamp, end, None, Some(a)));
        assert!(leases.attribution(ips[0], now).is_none());
        fs::remove_file(path(a)).unwrap();
        leases.sweep(now);
        assert!(leases.attribution(ips[2], now).is_none());
        assert_eq!(
            leases.attribution(ips[1], now),
            Some(Attribution::Account(user.into()))
        );
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn shared_nat_remains_authorized_when_one_browser_moves() {
        let dir = std::env::temp_dir().join(crate::sessions::random_token::<16>().unwrap());
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("policy-v1"), "").unwrap();
        let mut leases = Leases::new(&dir);
        let ip = "192.0.2.1".parse().unwrap();
        let new_ip = "192.0.2.2".parse().unwrap();
        let now = SystemTime::now();
        let end = now + Duration::from_secs(60);
        for user in ["alice", "ben"] {
            let key = digest(user);
            fs::write(dir.join(format!("allow-{key}")), "").unwrap();
            assert!(leases.transfer(
                ip,
                user,
                user,
                &policy_stamp(&dir, &key).unwrap(),
                end,
                None
            ));
        }
        assert_eq!(leases.attribution(ip, now), Some(Attribution::Shared));
        let stamp = policy_stamp(&dir, &digest("alice")).unwrap();
        assert!(leases.transfer(
            new_ip,
            "alice",
            "alice",
            &stamp,
            end,
            Some((ip, "alice", "alice"))
        ));
        assert_eq!(
            leases.attribution(ip, now),
            Some(Attribution::Account("ben".into()))
        );
        leases.revoke(&digest("alice"));
        assert_eq!(leases.attribution(new_ip, now), None);
        assert_eq!(leases.attribution(ip, end), None);
        fs::remove_dir_all(dir).unwrap();
    }
}
