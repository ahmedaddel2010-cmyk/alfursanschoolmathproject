#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════
#  تثبيت موقع قسم الرياضيات على خادم Ubuntu (مثل Oracle Cloud Always Free)
#  الاستخدام:  bash math-dept/deploy/oracle-setup.sh
#  آمن لإعادة التشغيل: استخدمه أيضًا لتحديث الموقع — البيانات لا تُمسح.
# ═══════════════════════════════════════════════════════════════════
set -euo pipefail

APP_SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR=/opt/math-dept
DATA_DIR=/var/lib/math-dept
BACKUP_DIR=/var/backups/math-dept
SERVICE=math-dept
PORT=3000

say() { printf '\n\033[1;35m▶ %s\033[0m\n' "$*"; }
[ -f "$APP_SRC/server.js" ] || { echo "لم يتم العثور على server.js في $APP_SRC"; exit 1; }

say "1/7 تحديث النظام وتثبيت الأدوات"
echo 'iptables-persistent iptables-persistent/autosave_v4 boolean true' | sudo debconf-set-selections
echo 'iptables-persistent iptables-persistent/autosave_v6 boolean true' | sudo debconf-set-selections
sudo DEBIAN_FRONTEND=noninteractive apt-get update -y
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y curl ca-certificates nginx rsync iptables-persistent

say "2/7 تثبيت Node.js 22"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs
fi
node -v

say "3/7 ذاكرة إضافية (swap) للخوادم الصغيرة"
if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

say "4/7 نسخ ملفات الموقع وتثبيت المكتبات"
id -u mathdept >/dev/null 2>&1 || sudo useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin mathdept
sudo mkdir -p "$APP_DIR" "$DATA_DIR" "$BACKUP_DIR"
sudo rsync -a --delete --exclude node_modules --exclude storage --exclude .env "$APP_SRC/" "$APP_DIR/"
cd "$APP_DIR" && sudo npm ci --omit=dev --no-audit --no-fund
sudo chown -R mathdept:mathdept "$APP_DIR" "$DATA_DIR"

say "5/7 تشغيل الموقع كخدمة دائمة (يعمل تلقائيًا بعد إعادة التشغيل)"
sudo tee /etc/systemd/system/$SERVICE.service >/dev/null <<EOF
[Unit]
Description=Math Department website
After=network.target

[Service]
User=mathdept
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
Environment=PORT=$PORT
Environment=STORAGE_DIR=$DATA_DIR
Environment=TRUST_PROXY=1
Environment=MAX_UPLOAD_MB=500
ExecStart=/usr/bin/node --no-warnings server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable $SERVICE >/dev/null 2>&1
sudo systemctl restart $SERVICE

say "6/7 إعداد Nginx وفتح المنفذ 80"
sudo tee /etc/nginx/sites-available/$SERVICE >/dev/null <<EOF
server {
    listen 80 default_server;
    server_name _;
    client_max_body_size 510M;
    proxy_request_buffering off;

    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 600s;
        proxy_send_timeout 600s;
    }
}
EOF
sudo ln -sf /etc/nginx/sites-available/$SERVICE /etc/nginx/sites-enabled/$SERVICE
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
# صور Oracle الافتراضية تحجب كل المنافذ عدا 22 في جدار الحماية الداخلي
for p in 80 443; do
  if ! sudo iptables -C INPUT -p tcp -m state --state NEW --dport $p -j ACCEPT 2>/dev/null; then
    pos=$(sudo iptables -L INPUT --line-numbers -n | awk '/REJECT/ {print $1; exit}')
    if [ -n "$pos" ]; then sudo iptables -I INPUT "$pos" -p tcp -m state --state NEW --dport $p -j ACCEPT
    else sudo iptables -A INPUT -p tcp -m state --state NEW --dport $p -j ACCEPT; fi
  fi
done
sudo netfilter-persistent save >/dev/null 2>&1 || true

say "7/7 نسخ احتياطي يومي (آخر 14 يومًا)"
sudo tee /etc/cron.daily/math-dept-backup >/dev/null <<EOF
#!/bin/sh
tar -czf $BACKUP_DIR/backup-\$(date +%F).tar.gz -C $DATA_DIR . 2>/dev/null
find $BACKUP_DIR -name 'backup-*.tar.gz' -mtime +14 -delete
EOF
sudo chmod +x /etc/cron.daily/math-dept-backup

sleep 2
if curl -fsS "http://127.0.0.1:$PORT/api/structure" >/dev/null; then
  IP=$(curl -fsS --max-time 5 https://api.ipify.org || hostname -I | awk '{print $1}')
  printf '\n\033[1;32m════════════════════════════════════════════\n'
  printf '  ✓ الموقع يعمل الآن!\n'
  printf '  افتح:  http://%s\n' "$IP"
  printf '  كلمة مرور المعلمين الأولية: Teacher1234 — غيّرها فورًا من لوحة التحكم\n'
  printf '════════════════════════════════════════════\033[0m\n\n'
  printf 'إذا لم يفتح الرابط: تأكد من إضافة قاعدة Ingress للمنفذ 80 في Security List.\n'
else
  echo "✗ لم يبدأ الموقع. آخر السجلات:"; sudo journalctl -u $SERVICE -n 30 --no-pager; exit 1
fi
