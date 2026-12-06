-- 操作者の記録 (docs/persistence.md「操作者の記録」)
--
-- 誰がそのレコードを作ったか (created_by) と、最後に変えたか (updated_by) をメールアドレスで持つ。
-- 値はブラウザからは受け取らず、Worker が Cloudflare Access の認証ヘッダー
-- (Cf-Access-Authenticated-User-Email) から書く。ヘッダーがない (ローカル開発など) ときは NULL。
-- created_by は最初に入れたときだけ書き、更新では変えない。updated_by は書くたびに上書きする。
-- 既存の行は NULL (= 記録なし) のまま。列は NULL 可なので、この列を知らない旧 Worker でも動く。
-- rev と同じく、ロットは商品と丸ごと書き直すので lots には持たせない (商品の updated_by が兼ねる)。
ALTER TABLE products ADD COLUMN created_by TEXT;
ALTER TABLE products ADD COLUMN updated_by TEXT;
ALTER TABLE warehouses ADD COLUMN created_by TEXT;
ALTER TABLE warehouses ADD COLUMN updated_by TEXT;
ALTER TABLE categories ADD COLUMN created_by TEXT;
ALTER TABLE categories ADD COLUMN updated_by TEXT;
ALTER TABLE stock_transactions ADD COLUMN created_by TEXT;
ALTER TABLE stock_transactions ADD COLUMN updated_by TEXT;
ALTER TABLE inbound_plans ADD COLUMN created_by TEXT;
ALTER TABLE inbound_plans ADD COLUMN updated_by TEXT;
ALTER TABLE suppliers ADD COLUMN created_by TEXT;
ALTER TABLE suppliers ADD COLUMN updated_by TEXT;
ALTER TABLE customers ADD COLUMN created_by TEXT;
ALTER TABLE customers ADD COLUMN updated_by TEXT;
ALTER TABLE sales_orders ADD COLUMN created_by TEXT;
ALTER TABLE sales_orders ADD COLUMN updated_by TEXT;
ALTER TABLE purchase_order_prints ADD COLUMN created_by TEXT;
ALTER TABLE purchase_order_prints ADD COLUMN updated_by TEXT;
ALTER TABLE sales_document_items ADD COLUMN created_by TEXT;
ALTER TABLE sales_document_items ADD COLUMN updated_by TEXT;
ALTER TABLE payment_items ADD COLUMN created_by TEXT;
ALTER TABLE payment_items ADD COLUMN updated_by TEXT;
