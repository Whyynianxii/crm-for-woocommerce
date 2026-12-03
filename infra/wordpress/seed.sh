#!/bin/sh
set -eu

cd /var/www/html

echo "[wp-seed] Waiting for MariaDB..."
until wp db check --allow-root >/dev/null 2>&1; do
  sleep 2
done

if ! wp core is-installed --allow-root >/dev/null 2>&1; then
  echo "[wp-seed] Installing WordPress..."
  wp core install \
    --url="http://localhost:8080" \
    --title="Demo WooCommerce Store" \
    --admin_user="${WP_ADMIN_USER}" \
    --admin_password="${WP_ADMIN_PASSWORD}" \
    --admin_email="${WP_ADMIN_EMAIL}" \
    --skip-email \
    --allow-root
fi

wp rewrite structure '/%postname%/' --allow-root

if ! wp plugin is-installed woocommerce --allow-root >/dev/null 2>&1; then
  echo "[wp-seed] Installing WooCommerce..."
  wp plugin install woocommerce --activate --allow-root
else
  wp plugin activate woocommerce --allow-root
fi

# Ensure WooCommerce database tables & REST API keys exist
wp wc tool run install_pages --user=1 --allow-root >/dev/null 2>&1 || true

# Seed deterministic REST API key safely via $wpdb->prepare if not present
wp eval '
global $wpdb;
$key = getenv("WOO_CONSUMER_KEY") ?: "";
$secret = getenv("WOO_CONSUMER_SECRET") ?: "";
if ($key !== "" && $secret !== "") {
  $exists = (int) $wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->prefix}woocommerce_api_keys WHERE description = '\''CRM-for-WooCommerce'\''");
  if ($exists === 0) {
    $hash = hash_hmac("sha256", $key, "wc-api");
    $trunc = substr($key, -7);
    $wpdb->query($wpdb->prepare(
      "INSERT INTO {$wpdb->prefix}woocommerce_api_keys (user_id, description, permissions, consumer_key, consumer_secret, truncated_key) VALUES (%d, %s, %s, %s, %s, %s)",
      1, "CRM-for-WooCommerce", "read_write", $hash, $secret, $trunc
    ));
  }
}
' --allow-root || true

# Seed sample products if none exist
PRODUCT_COUNT=$(wp post list --post_type=product --format=count --allow-root)
if [ "${PRODUCT_COUNT}" -eq "0" ]; then
  echo "[wp-seed] Seeding sample products, customers, and orders..."
  P1=$(wp wc product create --name="Artisan Espresso Blend" --type=simple --regular_price="24.00" --sku="ESP-001" --user=1 --porcelain --allow-root)
  P2=$(wp wc product create --name="Ceramic Pour-Over Dripper" --type=simple --regular_price="48.00" --sku="DRP-002" --user=1 --porcelain --allow-root)
  P3=$(wp wc product create --name="Precision Gooseneck Kettle" --type=simple --regular_price="89.00" --sku="KTL-003" --user=1 --porcelain --allow-root)

  C1=$(wp wc customer create --email="alice.chen@example.com" --first_name="Alice" --last_name="Chen" --username="alicechen" --password="DemoUser123!" --user=1 --porcelain --allow-root)
  C2=$(wp wc customer create --email="marcus.vance@example.com" --first_name="Marcus" --last_name="Vance" --username="marcusv" --password="DemoUser123!" --user=1 --porcelain --allow-root)
  C3=$(wp wc customer create --email="priya.nair@example.com" --first_name="Priya" --last_name="Nair" --username="priyan" --password="DemoUser123!" --user=1 --porcelain --allow-root)

  wp wc shop_order create --customer_id="${C1}" --status="completed" --line_items="[{\"product_id\":${P1},\"quantity\":2},{\"product_id\":${P2},\"quantity\":1}]" --user=1 --allow-root >/dev/null
  wp wc shop_order create --customer_id="${C1}" --status="completed" --line_items="[{\"product_id\":${P3},\"quantity\":1}]" --user=1 --allow-root >/dev/null
  wp wc shop_order create --customer_id="${C2}" --status="processing" --line_items="[{\"product_id\":${P2},\"quantity\":1}]" --user=1 --allow-root >/dev/null
  wp wc shop_order create --customer_id="${C3}" --status="completed" --line_items="[{\"product_id\":${P1},\"quantity\":1}]" --user=1 --allow-root >/dev/null
  # Guest order (customer_id = 0)
  wp wc shop_order create --customer_id=0 --status="processing" --billing='{"first_name":"Elena","last_name":"Rostova","email":"elena.guest@example.com","city":"Austin","country":"US"}' --line_items="[{\"product_id\":${P3},\"quantity\":1}]" --user=1 --allow-root >/dev/null
fi

# Register WooCommerce webhooks pointing to CRM API
EXISTING_HOOKS=$(wp wc webhook list --format=count --user=1 --allow-root || echo "0")
if [ "${EXISTING_HOOKS}" -eq "0" ]; then
  echo "[wp-seed] Registering WooCommerce webhooks..."
  for TOPIC in "order.created" "order.updated" "order.deleted" "customer.created" "customer.updated"; do
    wp wc webhook create \
      --name="CRM ${TOPIC}" \
      --topic="${TOPIC}" \
      --delivery_url="http://api:4000/api/v1/webhooks/woocommerce" \
      --secret="${WOO_WEBHOOK_SECRET}" \
      --status="active" \
      --user=1 \
      --allow-root >/dev/null
  done
fi

echo "[wp-seed] Seed complete."
