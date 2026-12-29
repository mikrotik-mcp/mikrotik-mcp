---
title: "IPsec"
description: "IPsec IKEv1/IKEv2: profiles, peers, identities, proposals, policies, SAs (`/ip ipsec`)."
---

## Tools

- [Create IPsec Phase-1 Profile](#create_ipsec_profile)
- [List IPsec Phase-1 Profiles](#list_ipsec_profiles)
- [Get IPsec Phase-1 Profile Details](#get_ipsec_profile)
- [Update IPsec Phase-1 Profile](#update_ipsec_profile)
- [Remove IPsec Phase-1 Profile](#remove_ipsec_profile)
- [Create IPsec Peer Endpoint](#create_ipsec_peer)
- [List IPsec Peer Endpoints](#list_ipsec_peers)
- [Get IPsec Peer Endpoint Details](#get_ipsec_peer)
- [Update IPsec Peer Endpoint](#update_ipsec_peer)
- [Remove IPsec Peer Endpoint](#remove_ipsec_peer)
- [Create IPsec Identity (Auth Binding)](#create_ipsec_identity)
- [List IPsec Identity (Auth) Bindings](#list_ipsec_identities)
- [Remove IPsec Identity (Auth Binding)](#remove_ipsec_identity)
- [Create IPsec Phase-2 Proposal](#create_ipsec_proposal)
- [List IPsec Phase-2 Proposals](#list_ipsec_proposals)
- [Get IPsec Phase-2 Proposal Details](#get_ipsec_proposal)
- [Update IPsec Phase-2 Proposal](#update_ipsec_proposal)
- [Remove IPsec Phase-2 Proposal](#remove_ipsec_proposal)
- [Create IPsec Traffic Policy](#create_ipsec_policy)
- [List IPsec Traffic Policies](#list_ipsec_policies)
- [Remove IPsec Traffic Policy](#remove_ipsec_policy)
- [Get IPsec Active Peers (Live Sessions)](#get_ipsec_active_peers)
- [Get IPsec Installed Security Associations](#get_ipsec_installed_sa)
- [Flush All IPsec Installed SAs (Force Rekey)](#flush_ipsec_installed_sa)
- [Get IPsec Subsystem Statistics](#get_ipsec_statistics)
- [Edit one IPsec policy](#update_ipsec_policy)
- [Disconnect one active IPsec session](#disconnect_ipsec_peer)
- [Disconnect all active IPsec peers](#disconnect_all_ipsec_peers)
- [Edit an IPsec identity](#update_ipsec_identity)
- [Provision an IPsec key on the router](#manage_ipsec_key_material)

## create_ipsec_profile

**Create IPsec Phase-1 Profile** · Risk: **write**

Creates an IPsec phase-1 profile (`/ip ipsec profile add`) — the IKE algorithm set (DH group, encryption, hash, lifetime, NAT-T, DPD) shared by one or more peers. A profile governs IKE negotiation only; for the ESP/AH parameters negotiated inside the tunnel use create_ipsec_proposal, for the remote endpoint use create_ipsec_peer, and for the authentication credentials use create_ipsec_identity. Copies return the verified ID. A new entry returns the newly created profile's detail print including its name.

| Parameter              | Required | Definition                                                                                                             |
| ---------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `copy_from`            | No       | Copy a stable .id into a new name. Omitted algorithms are inherited. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `ppk`                  | No       | IKEv2 PPK mode or configured key name `{"type":"string","minLength":1}`                                                |
| `proposal_check`       | No       | `{"type":"string","enum":["obey","strict","claim","exact"]}`                                                           |
| `lifebytes`            | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}`                                                            |
| `name`                 | Yes      | Name for the new IPsec profile `{"type":"string","minLength":1}`                                                       |
| `dh_group`             | No       | Diffie-Hellman group, e.g. 'modp2048' `{"type":"string"}`                                                              |
| `enc_algorithm`        | No       | Encryption algorithm, e.g. 'aes-256' `{"type":"string"}`                                                               |
| `hash_algorithm`       | No       | Hash algorithm, e.g. 'sha256' `{"type":"string"}`                                                                      |
| `prf_algorithm`        | No       | PRF algorithm, e.g. 'auto' or 'sha256' `{"type":"string"}`                                                             |
| `lifetime`             | No       | Phase-1 lifetime, e.g. '1d' `{"type":"string"}`                                                                        |
| `nat_traversal`        | No       | Enable NAT-T `{"type":"boolean"}`                                                                                      |
| `dpd_interval`         | No       | Dead peer detection interval, e.g. '2m' `{"type":"string"}`                                                            |
| `dpd_maximum_failures` | No       | DPD max failures before drop `{"type":"integer","minimum":1,"maximum":9007199254740991}`                               |

## list_ipsec_profiles

**List IPsec Phase-1 Profiles** · Risk: **read**

Lists IPsec phase-1 profiles (`/ip ipsec profile print`) — the named IKE algorithm sets configured on the device. Use to discover profile names before referencing one in create_ipsec_peer or update_ipsec_peer. For phase-2 algorithm sets use list_ipsec_proposals; for remote endpoints use list_ipsec_peers; for auth credentials use list_ipsec_identities; for traffic selectors use list_ipsec_policies. Returns a table of all matching profiles or 'No IPsec profiles found.' if none exist. Optionally filter by partial name match via name_filter.

| Parameter     | Required | Definition                             |
| ------------- | -------- | -------------------------------------- |
| `name_filter` | No       | Partial name match `{"type":"string"}` |

## get_ipsec_profile

**Get IPsec Phase-1 Profile Details** · Risk: **read**

Fetches full detail for a single IPsec phase-1 profile (`/ip ipsec profile print detail`) by exact name — use when you need the full algorithm and DPD configuration of one entry. For all profiles use list_ipsec_profiles; for phase-2 details use get_ipsec_proposal. Returns the full detail block or a not-found message.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## update_ipsec_profile

**Update IPsec Phase-1 Profile** · Risk: **write-idempotent**

Updates an existing IPsec phase-1 profile (`/ip ipsec profile set`) by name — changes IKE algorithm, lifetime, NAT-T, or DPD settings without recreating the profile. For phase-2 algorithm changes use update_ipsec_proposal; for peer endpoint changes use update_ipsec_peer. Supply only the fields to change; unchanged fields are left as-is. Returns the updated profile detail on success.

| Parameter              | Required | Definition                                                                                                                                                                                                                                                   |
| ---------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ppk`                  | No       | IKEv2 PPK mode or configured key name `{"type":"string","minLength":1}`                                                                                                                                                                                      |
| `proposal_check`       | No       | `{"type":"string","enum":["obey","strict","claim","exact"]}`                                                                                                                                                                                                 |
| `lifebytes`            | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}`                                                                                                                                                                                                  |
| `unset`                | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `name`                 | Yes      | Current name of the IPsec profile to update `{"type":"string"}`                                                                                                                                                                                              |
| `new_name`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `dh_group`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `enc_algorithm`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `hash_algorithm`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `prf_algorithm`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `lifetime`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `nat_traversal`        | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `dpd_interval`         | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `dpd_maximum_failures` | No       | `{"type":"integer","minimum":1,"maximum":9007199254740991}`                                                                                                                                                                                                  |

## remove_ipsec_profile

**Remove IPsec Phase-1 Profile** · Risk: **destructive**

Removes an IPsec phase-1 profile (`/ip ipsec profile remove`) by exact name. Existence-checked before deletion — returns a not-found message if the profile does not exist rather than erroring. Removing a profile that is still referenced by active peers will cause those peers to lose their IKE algorithm configuration. For peers use remove_ipsec_peer; for proposals use remove_ipsec_proposal.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## create_ipsec_peer

**Create IPsec Peer Endpoint** · Risk: **write**

Creates an IPsec peer (`/ip ipsec peer add`) — the named remote-gateway entry that controls IKE exchange mode, remote address, and local source address. Use to define the far-end of a site-to-site VPN or a road-warrior responder (set address='0.0.0.0/0' and passive=true for responder-only). A peer defines WHO and HOW to reach; for the authentication credentials use create_ipsec_identity, for the IKE algorithm set use create_ipsec_profile, and for the traffic selector use create_ipsec_policy. exchange_mode accepts 'main', 'aggressive', or 'ike2' (default 'ike2'). Copies return the verified ID. A new entry returns the newly created peer's full detail.

| Parameter              | Required | Definition                                                                                                                                                                              |
| ---------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`            | No       | Copy a stable .id with disabled=true. Review inherited settings before enabling. Supply a new address. Omitted ppk_secret is cleared. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `ppk_secret`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                       |
| `name`                 | Yes      | Name for the new IPsec peer `{"type":"string","minLength":1}`                                                                                                                           |
| `address`              | No       | Remote address, e.g. '203.0.113.1' or '0.0.0.0/0' for responder `{"type":"string"}`                                                                                                     |
| `profile`              | No       | Phase-1 profile name `{"type":"string"}`                                                                                                                                                |
| `exchange_mode`        | No       | IKE exchange mode `{"type":"string","enum":["main","aggressive","ike2"]}`                                                                                                               |
| `local_address`        | No       | `{"type":"string"}`                                                                                                                                                                     |
| `port`                 | No       | UDP port for IKE negotiation (default 500) `{"type":"integer","minimum":1,"maximum":65535}`                                                                                             |
| `passive`              | No       | Passive (responder only) `{"type":"boolean"}`                                                                                                                                           |
| `send_initial_contact` | No       | `{"type":"boolean"}`                                                                                                                                                                    |
| `comment`              | No       | `{"type":"string"}`                                                                                                                                                                     |
| `disabled`             | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                    |

## list_ipsec_peers

**List IPsec Peer Endpoints** · Risk: **read**

Lists configured IPsec peer entries (`/ip ipsec peer print`) — the static remote-gateway definitions, not live sessions. Use to find peer names before passing them to create_ipsec_identity, update_ipsec_peer, or remove_ipsec_peer. For live established IKE sessions use get_ipsec_active_peers instead. For phase-1 algorithm sets use list_ipsec_profiles; for auth bindings use list_ipsec_identities. Optionally filter by partial name via name_filter. Returns a table of matching peers or 'No IPsec peers found.' if none exist.

| Parameter     | Required | Definition                             |
| ------------- | -------- | -------------------------------------- |
| `name_filter` | No       | Partial name match `{"type":"string"}` |

## get_ipsec_peer

**Get IPsec Peer Endpoint Details** · Risk: **read**

Fetches full detail for a single configured IPsec peer (`/ip ipsec peer print detail`) by exact name. Use to inspect exchange mode, address, profile binding, and flags for one peer entry. For all peers use list_ipsec_peers; for live session status use get_ipsec_active_peers. Returns the full detail block or a not-found message.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## update_ipsec_peer

**Update IPsec Peer Endpoint** · Risk: **write-idempotent**

Updates an existing IPsec peer entry (`/ip ipsec peer set`) by name — changes remote address, exchange mode, profile, local address, or passive flag without removing and recreating the peer. For IKE algorithm changes use update_ipsec_profile; for auth credential changes use create_ipsec_identity, update_ipsec_identity or remove_ipsec_identity. Supply only the fields to change; unchanged fields are left as-is. Returns the updated peer detail on success.

| Parameter              | Required | Definition                                                                                                                                                                                                                                                   |
| ---------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ppk_secret`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `unset`                | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `name`                 | Yes      | Current name of the IPsec peer to update `{"type":"string"}`                                                                                                                                                                                                 |
| `new_name`             | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `address`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `profile`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `exchange_mode`        | No       | `{"type":"string","enum":["main","aggressive","ike2"]}`                                                                                                                                                                                                      |
| `local_address`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `port`                 | No       | `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                                                                                                                             |
| `passive`              | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `send_initial_contact` | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `comment`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`             | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |

## remove_ipsec_peer

**Remove IPsec Peer Endpoint** · Risk: **destructive**

Removes an IPsec peer entry (`/ip ipsec peer remove`) by exact name. Existence-checked before deletion — returns a not-found message if the peer does not exist rather than erroring. Removing a peer tears down any active IKE session associated with it; associated identities and policies remain and should be cleaned up separately via remove_ipsec_identity and remove_ipsec_policy.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## create_ipsec_identity

**Create IPsec Identity (Auth Binding)** · Risk: **write**

Creates an IPsec identity (`/ip ipsec identity add`) — the authentication binding that ties a peer to its credentials (pre-shared key, RSA certificate, or EAP). An identity is mandatory alongside every peer before IKE negotiation can succeed. The peer field must match an existing peer name from list_ipsec_peers. auth_method supports PSK, XAuth, RSA key and signature modes, 'digital-signature', 'eap', or 'eap-radius'; supply secret for PSK, certificate for RSA/digital-signature. generate_policy ('port-override'/'port-strict') and mode_config enable dynamic policy creation for road-warrior/IKEv2 EAP clients. For the remote endpoint use create_ipsec_peer; for traffic selectors use create_ipsec_policy. Returns the verified identity ID. Check public policy and certificate settings with read_routeros_table on /ip/ipsec/identity.

| Parameter               | Required | Definition                                                                                                                                                                                                                  |
| ----------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`             | No       | Copy a stable .id with disabled=true. Review inherited settings before enabling. Only static pre-shared-key sources. Supply a fresh secret and a peer without identities. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `key`                   | No       | RouterOS key name for RSA authentication `{"type":"string","minLength":1}`                                                                                                                                                  |
| `remote_key`            | No       | RouterOS public key name for the peer `{"type":"string","minLength":1}`                                                                                                                                                     |
| `username`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                           |
| `password`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                           |
| `peer`                  | Yes      | Peer name this identity authenticates `{"type":"string"}`                                                                                                                                                                   |
| `auth_method`           | No       | Authentication method `{"default":"pre-shared-key","type":"string","enum":["pre-shared-key","digital-signature","eap","eap-radius","pre-shared-key-xauth","rsa-key","rsa-signature-hybrid","rsa-signature"]}`               |
| `secret`                | No       | Pre-shared key secret `{"type":"string"}`                                                                                                                                                                                   |
| `my_id`                 | No       | `{"type":"string"}`                                                                                                                                                                                                         |
| `remote_id`             | No       | `{"type":"string"}`                                                                                                                                                                                                         |
| `match_by`              | No       | How the remote peer is matched to this identity `{"type":"string","enum":["remote-id","certificate"]}`                                                                                                                      |
| `generate_policy`       | No       | `{"type":"string","enum":["no","port-override","port-strict"]}`                                                                                                                                                             |
| `mode_config`           | No       | `{"type":"string"}`                                                                                                                                                                                                         |
| `policy_template_group` | No       | `{"type":"string"}`                                                                                                                                                                                                         |
| `certificate`           | No       | `{"type":"string"}`                                                                                                                                                                                                         |
| `remote_certificate`    | No       | Remote peer's certificate name (rsa/digital-signature auth) `{"type":"string"}`                                                                                                                                             |
| `eap_methods`           | No       | For auth_method=eap only. Comma-separated eap-tls, eap-ttls, eap-peap or eap-mschapv2 in preference order. `{"type":"string","pattern":"^eap-(?:tls\|ttls\|peap\|mschapv2)(?:,eap-(?:tls\|ttls\|peap\|mschapv2))*$"}`       |
| `notrack_chain`         | No       | Raw firewall chain to bypass connection tracking for matched traffic `{"type":"string"}`                                                                                                                                    |
| `comment`               | No       | `{"type":"string"}`                                                                                                                                                                                                         |
| `disabled`              | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                        |

## list_ipsec_identities

**List IPsec Identity (Auth) Bindings** · Risk: **read**

Lists IPsec identity entries (`/ip ipsec identity print`) — the authentication bindings that map peers to their credentials (PSK, certificate, EAP). Use to find the internal `.id` needed by remove_ipsec_identity, or to audit which auth method each peer uses. Secret values are masked. For peer endpoint configuration use list_ipsec_peers; for phase-1 algorithm sets use list_ipsec_profiles. Optionally filter by partial peer name via peer_filter. Returns a table of matching identities or 'No IPsec identities found.' if none exist.

| Parameter     | Required | Definition                                  |
| ------------- | -------- | ------------------------------------------- |
| `peer_filter` | No       | Partial peer name match `{"type":"string"}` |

## remove_ipsec_identity

**Remove IPsec Identity (Auth Binding)** · Risk: **destructive**

Removes an IPsec identity entry (`/ip ipsec identity remove`) by its internal `.id` (e.g. '*1') obtained from list_ipsec_identities. Existence-checked before deletion — returns a not-found message if the ID is absent. Removing an identity leaves the peer entry intact but IKE negotiation will fail without credentials; remove the peer afterwards with remove_ipsec_peer if needed. Identities have no update tool — to change credentials, remove and recreate via create_ipsec_identity.

| Parameter     | Required | Definition                                                   |
| ------------- | -------- | ------------------------------------------------------------ |
| `identity_id` | Yes      | Internal .id from list output, e.g. '*1' `{"type":"string"}` |

## create_ipsec_proposal

**Create IPsec Phase-2 Proposal** · Risk: **write**

Creates an IPsec phase-2 proposal (`/ip ipsec proposal add`) — the named ESP/AH algorithm set (auth, encryption, PFS group, SA lifetime) used by IPsec policies. A proposal defines WHAT transforms protect the data inside the tunnel; for IKE algorithm settings (phase-1) use create_ipsec_profile instead. auth_algorithms e.g. 'sha256'; enc_algorithms e.g. 'aes-256-cbc'; pfs_group e.g. 'modp2048'; lifetime e.g. '30m'. Reference the proposal name in create_ipsec_policy via the proposal field. Copies return the verified ID. A new entry returns the newly created proposal's detail on success.

| Parameter         | Required | Definition                                                                                                                                     |
| ----------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`       | No       | Copy a stable .id with disabled=true. Review inherited settings before enabling. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`             |
| `name`            | Yes      | Name for the new IPsec proposal `{"type":"string","minLength":1}`                                                                              |
| `auth_algorithms` | No       | For AES-GCM or ChaCha20-Poly1305 only, omit this field or supply an empty string. These algorithms provide authentication. `{"type":"string"}` |
| `enc_algorithms`  | No       | Encryption algorithms, e.g. 'aes-256-cbc' `{"type":"string"}`                                                                                  |
| `pfs_group`       | No       | PFS group, e.g. 'modp2048' `{"type":"string"}`                                                                                                 |
| `lifetime`        | No       | Phase-2 lifetime, e.g. '30m' `{"type":"string"}`                                                                                               |
| `comment`         | No       | `{"type":"string"}`                                                                                                                            |
| `disabled`        | No       | `{"default":false,"type":"boolean"}`                                                                                                           |

## list_ipsec_proposals

**List IPsec Phase-2 Proposals** · Risk: **read**

Lists IPsec phase-2 proposal entries (`/ip ipsec proposal print`) — the named ESP/AH algorithm sets available for use by policies. Use to discover proposal names before referencing one in create_ipsec_policy. For IKE/phase-1 algorithm sets use list_ipsec_profiles; for traffic selectors use list_ipsec_policies. Optionally filter by partial name via name_filter. Returns a table of matching proposals or 'No IPsec proposals found.' if none exist.

| Parameter     | Required | Definition                             |
| ------------- | -------- | -------------------------------------- |
| `name_filter` | No       | Partial name match `{"type":"string"}` |

## get_ipsec_proposal

**Get IPsec Phase-2 Proposal Details** · Risk: **read**

Fetches full detail for a single IPsec phase-2 proposal (`/ip ipsec proposal print detail`) by exact name. Use when you need the complete algorithm configuration of one proposal. For all proposals use list_ipsec_proposals; for phase-1 IKE profile detail use get_ipsec_profile. Returns the full detail block or a not-found message.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## update_ipsec_proposal

**Update IPsec Phase-2 Proposal** · Risk: **write-idempotent**

Updates an existing IPsec phase-2 proposal (`/ip ipsec proposal set`) by name — changes ESP/AH auth algorithms, encryption algorithms, PFS group, or SA lifetime without recreating the proposal. For IKE/phase-1 algorithm changes use update_ipsec_profile. Supply only the fields to change; unchanged fields are left as-is. Returns the updated proposal detail on success.

| Parameter         | Required | Definition                                                                                                                                                                                                                                                   |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `unset`           | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `name`            | Yes      | Current name of the IPsec proposal to update `{"type":"string"}`                                                                                                                                                                                             |
| `new_name`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `auth_algorithms` | No       | For AES-GCM or ChaCha20-Poly1305 only, omit this field or supply an empty string. These algorithms provide authentication. `{"type":"string"}`                                                                                                               |
| `enc_algorithms`  | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `pfs_group`       | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `lifetime`        | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `comment`         | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`        | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |

## remove_ipsec_proposal

**Remove IPsec Phase-2 Proposal** · Risk: **destructive**

Removes an IPsec phase-2 proposal (`/ip ipsec proposal remove`) by exact name. Existence-checked before deletion — returns a not-found message if the proposal does not exist rather than erroring. Removing a proposal referenced by active policies will cause those policies to lose their SA parameters. For phase-1 profiles use remove_ipsec_profile; for peers use remove_ipsec_peer.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## create_ipsec_policy

**Create IPsec Traffic Policy** · Risk: **write**

Creates an IPsec policy (`/ip ipsec policy add`) — the traffic selector that decides which source/destination subnet pairs are encrypted, discarded, or passed through, and how (tunnel vs transport mode, which peer and proposal to use). A policy is the glue between traffic and a configured peer+proposal; for the peer endpoint use create_ipsec_peer, for ESP/AH algorithms use create_ipsec_proposal. action accepts 'encrypt' (default), 'discard', or 'none'; tunnel=true enables tunnel mode (site-to-site VPN); set template=true for a policy template used with generate_policy on the identity (road-warrior / dynamic-IP clients). src_address and dst_address are CIDR subnets, e.g. '10.0.0.0/24'. Copies return the verified ID. A new entry returns the full policy table detail after creation.

| Parameter         | Required | Definition                                                                                                                              |
| ----------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`       | No       | Copy a stable .id with disabled=true. Review inherited settings before enabling. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`      |
| `ipsec_protocols` | No       | `{"type":"string","minLength":1}`                                                                                                       |
| `place_before`    | No       | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                       |
| `peer`            | No       | Peer name this policy applies to `{"type":"string"}`                                                                                    |
| `src_address`     | No       | Source subnet, e.g. '10.0.0.0/24' `{"type":"string"}`                                                                                   |
| `src_port`        | No       | Port to match. Use any or 0 for all ports. `{"anyOf":[{"type":"string","const":"any"},{"type":"integer","minimum":0,"maximum":65535}]}` |
| `dst_address`     | No       | Destination subnet, e.g. '10.0.1.0/24' `{"type":"string"}`                                                                              |
| `dst_port`        | No       | Port to match. Use any or 0 for all ports. `{"anyOf":[{"type":"string","const":"any"},{"type":"integer","minimum":0,"maximum":65535}]}` |
| `protocol`        | No       | `{"type":"string"}`                                                                                                                     |
| `action`          | No       | `{"type":"string","enum":["encrypt","discard","none"]}`                                                                                 |
| `level`           | No       | `{"type":"string","enum":["require","unique","use"]}`                                                                                   |
| `proposal`        | No       | Phase-2 proposal name `{"type":"string"}`                                                                                               |
| `tunnel`          | No       | Tunnel mode (vs transport) `{"type":"boolean"}`                                                                                         |
| `sa_src_address`  | No       | `{"type":"string"}`                                                                                                                     |
| `sa_dst_address`  | No       | `{"type":"string"}`                                                                                                                     |
| `priority`        | No       | Policy ordering priority `{"type":"integer","minimum":0,"maximum":9007199254740991}`                                                    |
| `template`        | No       | Policy template (for dynamic policies) `{"type":"boolean"}`                                                                             |
| `group`           | No       | Policy template group (when template=true) `{"type":"string"}`                                                                          |
| `comment`         | No       | `{"type":"string"}`                                                                                                                     |
| `disabled`        | No       | `{"default":false,"type":"boolean"}`                                                                                                    |

## list_ipsec_policies

**List IPsec Traffic Policies** · Risk: **read**

Lists all IPsec traffic policies (`/ip ipsec policy print`) — the traffic selectors that control which subnet pairs are encrypted or discarded and via which peer/proposal. Use to find the internal `.id` needed by remove_ipsec_policy, or to audit which traffic is encrypted. For peer endpoint entries use list_ipsec_peers; for phase-2 algorithm sets use list_ipsec_proposals; for live SA state use get_ipsec_installed_sa. Returns a table of all policies or 'No IPsec policies found.' if none exist.

No tool-specific parameters.

## remove_ipsec_policy

**Remove IPsec Traffic Policy** · Risk: **destructive**

Removes an IPsec traffic policy (`/ip ipsec policy remove`) by its internal `.id` (e.g. '*1') obtained from list_ipsec_policies. Existence-checked before deletion — returns a not-found message if the ID is absent. Removing a policy stops encrypting or discarding the matched traffic immediately; the corresponding peer and proposal entries remain and can be removed separately via remove_ipsec_peer and remove_ipsec_proposal.

| Parameter   | Required | Definition                                                   |
| ----------- | -------- | ------------------------------------------------------------ |
| `policy_id` | Yes      | Internal .id from list output, e.g. '*1' `{"type":"string"}` |

## get_ipsec_active_peers

**Get IPsec Active Peers (Live Sessions)** · Risk: **read**

Returns the live runtime table of active IKE sessions (`/ip ipsec active-peers print`) — which peers are currently up, their uptime, local/remote addresses, and SA counts. Use to diagnose tunnel health or confirm a peer came up after configuration changes. This is read-only runtime state; for the static peer configuration use list_ipsec_peers. For the installed ESP/AH SAs (data-plane) use get_ipsec_installed_sa. Use .id, remote-address and spii together for disconnect_ipsec_peer. Enable stats for traffic counters. Returns the active-peers table or 'No active IPsec peers.' if no tunnels are up.

| Parameter        | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `local_address`  | No       | `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}` |
| `remote_address` | No       | `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}` |
| `side`           | No       | `{"type":"string","enum":["initiator","responder"]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `state`          | No       | `{"type":"string","enum":["spawning","starting","message-1-received","message-1-sent","message-2-received","message-2-sent","message-3-received","message-3-sent","message-4-received","established","expired","no-phase1","eap","crypto","qkd"]}`                                                                                                                                                                                                                                                                                                                                                                                           |
| `natt_peer`      | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `stats`          | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## get_ipsec_installed_sa

**Get IPsec Installed Security Associations** · Risk: **read**

Returns the live table of installed IPsec SAs (`/ip ipsec installed-sa print`) — the kernel-level ESP/AH entries currently protecting data-plane traffic, including SPI, cipher, lifetime remaining, and byte/packet counters. Use to confirm tunnel data-plane is active or to see which SAs will expire soon. For IKE control-plane sessions use get_ipsec_active_peers; for subsystem errors use get_ipsec_statistics. To force renegotiation use flush_ipsec_installed_sa. Returns the installed-SA table or 'No installed IPsec SAs.' if none are present.

| Parameter      | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src_address`  | No       | `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}` |
| `dst_address`  | No       | `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}` |
| `state`        | No       | `{"type":"string","enum":["larval","mature","dying","dead"]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `spi`          | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `seen_traffic` | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## flush_ipsec_installed_sa

**Flush All IPsec Installed SAs (Force Rekey)** · Risk: **destructive**

Flushes all installed IPsec SAs (`/ip ipsec installed-sa flush`) — removes every kernel-level ESP/AH entry, forcing all active tunnels to immediately renegotiate via IKE. Use to recover from stale or mismatched SAs after a proposal change, or to trigger fresh key material without rebooting. This is disruptive — all tunnels drop momentarily until IKE re-establishes them. To inspect SAs before flushing use get_ipsec_installed_sa. To see if peers come back up afterwards use get_ipsec_active_peers.

No tool-specific parameters.

## get_ipsec_statistics

**Get IPsec Subsystem Statistics** · Risk: **read**

Returns aggregate IPsec subsystem counters (`/ip ipsec statistics print`) — inbound and outbound errors, replay failures and policy mismatches. Use to spot packet-loss, replay errors, or policy mismatches at a global level. For per-SA byte/packet counters use get_ipsec_installed_sa; for live session state use get_ipsec_active_peers. Returns the statistics block or 'No IPsec statistics available.' if the router reports none.

No tool-specific parameters.

## update_ipsec_policy

**Edit one IPsec policy** · Risk: **dangerous**

Edit traffic selectors, peer, proposal, group, SA endpoints and action for one policy. Changes can interrupt an active VPN. Confirm a fresh stable .id. Only supplied properties change. Clear the comment with unset.

| Parameter         | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `confirm`         | Yes      | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `unset`           | No       | `{"maxItems":1,"type":"array","items":{"type":"string","const":"comment"}}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `peer`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src_address`     | No       | `{"anyOf":[{"type":"string","format":"cidrv4","pattern":"^((25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\/([0-9]\|[1-2][0-9]\|3[0-2])$"},{"type":"string","format":"cidrv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))\\/(12[0-8]\|1[01][0-9]\|[1-9]?[0-9])$"}]}` |
| `dst_address`     | No       | `{"anyOf":[{"type":"string","format":"cidrv4","pattern":"^((25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\/([0-9]\|[1-2][0-9]\|3[0-2])$"},{"type":"string","format":"cidrv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))\\/(12[0-8]\|1[01][0-9]\|[1-9]?[0-9])$"}]}` |
| `src_port`        | No       | Port to match. Use any or 0 for all ports. `{"anyOf":[{"type":"string","const":"any"},{"type":"integer","minimum":0,"maximum":65535}]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `dst_port`        | No       | Port to match. Use any or 0 for all ports. `{"anyOf":[{"type":"string","const":"any"},{"type":"integer","minimum":0,"maximum":65535}]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `protocol`        | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `action`          | No       | `{"type":"string","enum":["encrypt","discard","none"]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `level`           | No       | `{"type":"string","enum":["require","unique","use"]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `tunnel`          | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `sa_src_address`  | No       | `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}`                                                                  |
| `sa_dst_address`  | No       | `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}`                                                                  |
| `proposal`        | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `ipsec_protocols` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `template`        | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `group`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `comment`         | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `disabled`        | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `reason`          | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

## disconnect_ipsec_peer

**Disconnect one active IPsec session** · Risk: **dangerous**

Remove one live IKE session using its .id, remote-address and initiator SPI from get_ipsec_active_peers. May interrupt management access. The peer configuration is unchanged and the tunnel may reconnect immediately.

| Parameter                 | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `numbers`                 | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `expected_remote_address` | Yes      | `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}` |
| `expected_spii`           | Yes      | `{"type":"string","pattern":"^[0-9a-fA-F]{16}$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `confirm`                 | Yes      | `{"type":"boolean","const":true}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `reason`                  | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

## disconnect_all_ipsec_peers

**Disconnect all active IPsec peers** · Risk: **dangerous**

This RouterOS operation disconnects ALL remote IPsec peers. Use disconnect_ipsec_peer for one session. Review get_ipsec_active_peers and confirm full impact, peer count and management recovery first. Connections can return immediately.

| Parameter        | Required | Definition                                                                                                                                                                        |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `expected_count` | Yes      | `{"type":"integer","minimum":1,"maximum":1000000}`                                                                                                                                |
| `confirm_all`    | Yes      | `{"type":"boolean","const":true}`                                                                                                                                                 |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## update_ipsec_identity

**Edit an IPsec identity** · Risk: **dangerous**

Change a peer, certificate binding, mode configuration or policy generation on one identity. Credentials change only when explicitly supplied. May break tunnel negotiation. Confirm a fresh stable .id. Only supplied properties change. Clear the comment with unset.

| Parameter               | Required | Definition                                                                                                                                                                                                            |
| ----------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key`                   | No       | RouterOS key name for RSA authentication `{"type":"string","minLength":1}`                                                                                                                                            |
| `remote_key`            | No       | RouterOS public key name for the peer `{"type":"string","minLength":1}`                                                                                                                                               |
| `username`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                     |
| `password`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                     |
| `auth_method`           | No       | `{"type":"string","enum":["pre-shared-key","digital-signature","eap","eap-radius","pre-shared-key-xauth","rsa-key","rsa-signature-hybrid","rsa-signature"]}`                                                          |
| `my_id`                 | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                     |
| `remote_id`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                     |
| `match_by`              | No       | `{"type":"string","enum":["remote-id","certificate"]}`                                                                                                                                                                |
| `eap_methods`           | No       | For auth_method=eap only. Comma-separated eap-tls, eap-ttls, eap-peap or eap-mschapv2 in preference order. `{"type":"string","pattern":"^eap-(?:tls\|ttls\|peap\|mschapv2)(?:,eap-(?:tls\|ttls\|peap\|mschapv2))*$"}` |
| `notrack_chain`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                     |
| `policy_template_group` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                     |
| `secret`                | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                     |
| `id`                    | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                                                     |
| `confirm`               | Yes      | `{"type":"boolean"}`                                                                                                                                                                                                  |
| `unset`                 | No       | `{"maxItems":1,"type":"array","items":{"type":"string","const":"comment"}}`                                                                                                                                           |
| `peer`                  | No       | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                     |
| `certificate`           | No       | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                     |
| `remote_certificate`    | No       | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                     |
| `mode_config`           | No       | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                     |
| `generate_policy`       | No       | `{"type":"string","enum":["no","port-override","port-strict"]}`                                                                                                                                                       |
| `disabled`              | No       | `{"type":"boolean"}`                                                                                                                                                                                                  |
| `comment`               | No       | `{"type":"string","maxLength":512}`                                                                                                                                                                                   |
| `reason`                | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                     |

## manage_ipsec_key_material

**Provision an IPsec key on the router** · Risk: **dangerous**

Manage one IPsec peer's PSKs or local RSA keys. Generate RSA (8192 bits can block management for minutes), import a trusted local private file with a passphrase or explicitly import-unencrypted, import-public from a .pub or export only public PEM to a new .pub. No key output. Verify the peer first and inspect state after a timeout before retrying.

| Parameter        | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `request`        | Yes      | `{"oneOf":[{"type":"object","properties":{"action":{"type":"string","const":"generate"},"name":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$"},"bits":{"default":"4096","type":"string","enum":["2048","4096","8192"]}},"required":["action","name"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"import"},"name":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$"},"file":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.(?:pem\|key)$"},"passphrase":{"type":"string","minLength":1,"maxLength":512}},"required":["action","name","file","passphrase"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"import-unencrypted"},"name":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$"},"file":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.(?:pem\|key)$"}},"required":["action","name","file"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"import-public"},"name":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$"},"file":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.pub$"}},"required":["action","name","file"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"export-public"},"name":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$"},"file":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.pub$"}},"required":["action","name","file"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"generate-psk"},"peer":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$"},"count":{"description":"Batch limit of 256 keys per call. Defaults to one.","type":"integer","minimum":1,"maximum":256},"size":{"description":"Explicit key size in bytes. Omit for the RouterOS default.","type":"integer","minimum":256,"maximum":1024}},"required":["action","peer"],"additionalProperties":false}]}` |
| `confirm_target` | Yes      | Repeat action, name or peer, then filename if applicable. Append supplied PSK count=N then size=N, or bits=8192 for 8192-bit RSA. Separate with spaces. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
