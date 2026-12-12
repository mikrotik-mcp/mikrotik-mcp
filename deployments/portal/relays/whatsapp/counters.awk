# HAProxy prefixes its CSV header with "# ". Resolve columns by name so an
# upgrade can add fields without changing the meaning of recorded history.
BEGIN { FS = "," }
NR == 1 {
    sub(/^# /, "")
    for (i = 1; i <= NF; i++) col[$i] = i
    n = split("pxname svname scur stot bin bout check_status", required, " ")
    for (i = 1; i <= n; i++) if (!(required[i] in col)) invalid = 1
    next
}
!invalid {
    listener = $(col["pxname"])
    server = $(col["svname"])
    if (server == "g_whatsapp_net_5222" && listener == "wa") health["chat"] = $(col["check_status"])
    if (listener == "wa_whatsapp_net") {
        if (server == "whatsapp_net_443") health["media"] = $(col["check_status"])
        if (server == "whatsapp_net_spare" && $(col["check_status"]) == "L4OK") spare_up = 1
    }
    if (server != "FRONTEND") next
    if (listener == "haproxy_v4_https" || listener == "haproxy_v4_xmpp") channel = "chat"
    else if (listener == "haproxy_v4_whatsapp_net") channel = "media"
    else next
    if (seen[listener]++) invalid = 1
    n = split("bin bout stot scur", fields, " ")
    for (i = 1; i <= n; i++) {
        value = $(col[fields[i]])
        if (value !~ /^[0-9]+$/) invalid = 1
        counters[channel,fields[i]] += value
        if (counters[channel,fields[i]] > 9007199254740991) invalid = 1
    }
}
function row(channel,    check,up) {
    check = health[channel]
    up = check == "L4OK" ? "true" : (check ~ /^(L4CON|L4TOUT|SOCKERR)$/ ? "false" : "null")
    printf "\"%s\":{\"uploadBytes\":%.0f,\"downloadBytes\":%.0f,\"connections\":%.0f,\"activeConnections\":%.0f,\"backendUp\":%s}", channel, counters[channel,"bin"], counters[channel,"bout"], counters[channel,"stot"], counters[channel,"scur"], up
}
END {
    if (invalid || !seen["haproxy_v4_https"] || !seen["haproxy_v4_xmpp"] || !seen["haproxy_v4_whatsapp_net"] || !("chat" in health) || !("media" in health)) exit 1
    printf "{\"version\":1,\"epoch\":\"%s\",\"sampledAt\":%s000,\"managedAccess\":%s,\"leaseSeconds\":%s,", epoch, sampled, managed, lease
    row("chat")
    printf ","
    if (spare_up) health["media"] = "L4OK"
    row("media")
    print "}"
}
