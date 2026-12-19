use base64::{engine::general_purpose::STANDARD, Engine};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

const CENTRAL_ASSETS: &[&str] = &[
    "central/index.html",
    "central/portal.css",
    "central/locale.js",
    "central/fonts/estedad-9fe77153.woff2",
    "central/qr.js",
    "central/portal.js",
    "central/passkeys.js",
    "central/portal-app.js",
    "central/manifest.webmanifest",
    "../../assets/pwa/sw.js",
    "central/icons/portal.svg",
    "central/icons/icon-180.png",
    "central/icons/icon-192.png",
    "central/icons/icon-512.png",
    "central/icons/badge-96.png",
];

fn write_gzip(dest: &Path, data: &[u8]) {
    let mut child = Command::new("gzip")
        .args(["-9", "-n", "-c"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("gzip must be available at build time to precompress static portal assets");
    child
        .stdin
        .take()
        .unwrap()
        .write_all(data)
        .expect("failed to feed data to gzip");
    let output = child.wait_with_output().expect("gzip failed");
    assert!(
        output.status.success() && !output.stdout.is_empty(),
        "gzip exited with status {}",
        output.status
    );
    fs::write(dest, output.stdout).unwrap();
}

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
    let hash: String = digest
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let build = &hash[..16];
    println!("cargo:rustc-env=PORTAL_BUILD_ID={build}");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let logo = fs::read_to_string("central/icons/portal.svg").unwrap();
    let mark_path = logo
        .split_once(r#"<path id="portal-mark" d=""#)
        .and_then(|(_, tail)| tail.split_once('"'))
        .expect("portal.svg must contain the shared portal-mark path")
        .0;
    assert!(
        !mark_path.is_empty()
            && mark_path.bytes().all(|c| {
                c.is_ascii_whitespace()
                    || c.is_ascii_digit()
                    || b"MmLlHhVvCcSsQqTtAaZzEe.,+-".contains(&c)
            }),
        "portal-mark must contain SVG path data"
    );
    let page = fs::read_to_string("central/index.html").unwrap();
    assert!(
        page.contains("__PORTAL_VERSION__")
            && page.contains("__PORTAL_BUILD__")
            && page.contains("__PORTAL_MARK_PATH__")
    );
    let page = page
        .replace("__PORTAL_VERSION__", &version)
        .replace("__PORTAL_BUILD__", build)
        .replace("__PORTAL_MARK_PATH__", mark_path);
    fs::write(out.join("central-index.html"), &page).unwrap();
    write_gzip(&out.join("central-index.html.gz"), page.as_bytes());
    let manifest = fs::read_to_string("central/manifest.webmanifest")
        .unwrap()
        .replace("__PORTAL_BUILD__", build);
    fs::write(out.join("central-manifest.webmanifest"), &manifest).unwrap();
    write_gzip(
        &out.join("central-manifest.webmanifest.gz"),
        manifest.as_bytes(),
    );
    let worker = fs::read_to_string("../../assets/pwa/sw.js").unwrap();
    let worker = format!(
        "globalThis.PORTAL_RELEASE = {{\"version\":\"{version}\",\"build\":\"{build}\"}};\n{worker}"
    );
    fs::write(out.join("central-worker.js"), &worker).unwrap();
    write_gzip(&out.join("central-worker.js.gz"), worker.as_bytes());
    for (src, out_name) in [
        ("central/portal.css", "central-portal.css.gz"),
        ("central/portal.js", "central-portal.js.gz"),
        ("central/passkeys.js", "central-passkeys.js.gz"),
        ("central/portal-app.js", "central-portal-app.js.gz"),
        ("central/locale.js", "central-locale.js.gz"),
        ("central/qr.js", "central-qr.js.gz"),
        ("central/icons/portal.svg", "central-portal.svg.gz"),
    ] {
        let bytes = fs::read(src).unwrap_or_else(|err| panic!("cannot read {src}: {err}"));
        write_gzip(&out.join(out_name), &bytes);
    }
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
