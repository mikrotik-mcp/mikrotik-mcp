use base64::{engine::general_purpose::STANDARD, Engine};
use sha2::{Digest, Sha256};
use std::{env, fs, path::PathBuf};

const CENTRAL_ASSETS: &[&str] = &[
    "central/index.html",
    "central/portal.css",
    "central/portal.js",
    "central/portal-app.js",
    "central/manifest.webmanifest",
    "../../assets/pwa/sw.js",
    "../../assets/pwa/icon-180.png",
    "../../assets/pwa/icon-192.png",
    "../../assets/pwa/icon-512.png",
    "../../assets/pwa/badge-96.png",
];

// The browser compares worker script bytes when checking for an update. Stamp the
// worker and page with the same identity, including releases that only change CSS.
fn build_central_release() {
    let version = env::var("CARGO_PKG_VERSION").unwrap();
    let mut digest = Sha256::new();
    digest.update(version.as_bytes());
    for path in CENTRAL_ASSETS {
        println!("cargo:rerun-if-changed={path}");
        let bytes = fs::read(path).unwrap_or_else(|err| panic!("cannot read {path}: {err}"));
        digest.update((bytes.len() as u64).to_be_bytes());
        digest.update(bytes);
    }
    let hash = format!("{:x}", digest.finalize());
    let build = &hash[..16];
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let page = fs::read_to_string("central/index.html").unwrap();
    assert!(page.contains("__PORTAL_VERSION__") && page.contains("__PORTAL_BUILD__"));
    let page = page
        .replace("__PORTAL_VERSION__", &version)
        .replace("__PORTAL_BUILD__", build);
    fs::write(out.join("central-index.html"), page).unwrap();
    let worker = fs::read_to_string("../../assets/pwa/sw.js").unwrap();
    let worker = format!(
        "globalThis.PORTAL_RELEASE = {{\"version\":\"{version}\",\"build\":\"{build}\"}};\n{worker}"
    );
    fs::write(out.join("central-worker.js"), worker).unwrap();
}

fn main() {
    build_central_release();
    let path = "templates/login.html";
    println!("cargo:rerun-if-changed={path}");
    let html = std::fs::read_to_string(path).unwrap().replace("\r\n", "\n");
    let script = html
        .split_once("<script>")
        .unwrap()
        .1
        .split_once("</script>")
        .unwrap()
        .0;
    assert!(
        !script.contains("{{") && !script.contains("{%"),
        "CSP requires a static inline script"
    );
    println!(
        "cargo:rustc-env=PORTAL_SCRIPT_HASH={}",
        STANDARD.encode(Sha256::digest(script.as_bytes()))
    );
}
