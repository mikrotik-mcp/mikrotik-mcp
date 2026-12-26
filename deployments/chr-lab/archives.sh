archive() {
  path="$cache/$2"
  if [ ! -f "$path" ]; then
    curl -fsSL --retry 3 --proto '=https' -o "$path.part" "https://download.mikrotik.com/routeros/$1/$2"
    mv "$path.part" "$path"
  fi
  echo "$3  $path" | shasum -a 256 -c -
  shift 3
  unzip -qo "$path" "$@" -d "$cache"
}
