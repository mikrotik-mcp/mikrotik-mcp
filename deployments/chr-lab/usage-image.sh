docker build --platform linux/amd64 -t "$usage" -f deployments/chr-lab/Dockerfile.usage deployments
docker image save --platform linux/amd64 -o "$cache/$archive_name" "$usage"
chmod a+r "$cache/$archive_name"
