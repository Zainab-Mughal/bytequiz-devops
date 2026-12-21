#!/usr/bin/env bash
# ------------------------------------------------------------------
# Installs Docker Engine + Docker Compose plugin on Ubuntu (EC2).
# Usage:   bash scripts/ec2-setup.sh
# Then log out and SSH in again so the "docker" group takes effect.
# ------------------------------------------------------------------
set -euo pipefail

echo ">>> Updating packages"
sudo apt-get update -y
sudo apt-get install -y ca-certificates curl unzip

echo ">>> Adding Docker's official GPG key and repository"
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

sudo tee /etc/apt/sources.list.d/docker.sources > /dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "$VERSION_CODENAME")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF

echo ">>> Installing Docker Engine and Compose plugin"
sudo apt-get update -y
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker

echo ">>> Allowing user '$USER' to run docker without sudo"
sudo usermod -aG docker "$USER"

docker --version || sudo docker --version
docker compose version || sudo docker compose version

echo ""
echo "Done. Now run:  exit   and SSH in again, then:  cd ~/bytequiz && docker compose up -d --build"
