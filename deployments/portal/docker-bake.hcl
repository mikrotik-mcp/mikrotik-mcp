group "default" {
  targets = ["portal", "socks5", "telegram"]
}

target "portal" {
  context = "."
  target  = "portal"
  tags    = ["mikrotik-portal:local"]
}

target "socks5" {
  context = "."
  target  = "socks5"
  tags    = ["mikrotik-socks5-access:local"]
}

target "telegram" {
  context = "."
  target  = "telegram"
  tags    = ["mikrotik-telemt-usage:local"]
}
