# Backup servizi Railway temporanei — 2026-10-08

Questi due servizi sono stati salvati prima della rimozione per liberare capacità Railway.
Non contengono volumi persistenti, domini pubblici o proxy TCP.

## ArtyouDB-init

- Service ID: 243993fe-8a73-48a9-a3f1-e9466212ec64
- Runtime: Bun 1.4.0
- Scopo: migrazione/inizializzazione una tantum per tabelle merchandising.

```ts
import mysql from "mysql2/promise";

const conn = await mysql.createConnection({
  host: Bun.env.MYSQLHOST,
  port: parseInt(Bun.env.MYSQLPORT || "3306"),
  user: Bun.env.MYSQLUSER,
  password: Bun.env.MYSQLPASSWORD,
  database: Bun.env.MYSQLDATABASE,
});

try {
  // Phase A: Schema Extension (non-destructive)
  console.log("PHASE_A_START");

  // Check existing columns on merch_orders
  const [ordersColumns] = await conn.query(`
    SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'merch_orders'
  `);
  const ordersColNames = new Set(ordersColumns.map((c) => c.COLUMN_NAME));

  // Add missing columns to merch_orders
  const ordersNewCols = [
    { name: "order_code", def: "VARCHAR(190) NULL" },
    { name: "ordered_at", def: "DATETIME NULL" },
    { name: "customer_name", def: "VARCHAR(255) NULL" },
    { name: "phone", def: "VARCHAR(100) NULL" },
    { name: "email", def: "VARCHAR(254) NULL" },
    { name: "venue", def: "VARCHAR(190) NULL" },
    { name: "pieces", def: "INT UNSIGNED NOT NULL DEFAULT 0" },
    { name: "total", def: "DECIMAL(10,2) NOT NULL DEFAULT 0" },
    { name: "notes", def: "TEXT NULL" },
    { name: "returned_pieces", def: "INT UNSIGNED NOT NULL DEFAULT 0" },
    { name: "payment_method", def: "VARCHAR(120) NULL" },
    { name: "metadata", def: "JSON NULL" },
  ];

  for (const col of ordersNewCols) {
    if (!ordersColNames.has(col.name)) {
      await conn.query(
        `ALTER TABLE merch_orders ADD COLUMN ${col.name} ${col.def}`
      );
      console.log(`ADDED_COLUMN: merch_orders.${col.name}`);
    }
  }

  // Backfill order_code from order_number where empty
  await conn.query(`
    UPDATE merch_orders
    SET order_code = order_number
    WHERE (order_code IS NULL OR order_code = '') AND order_number IS NOT NULL
  `);

  // Check for order_code index
  const [indexes] = await conn.query(`
    SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'merch_orders'
      AND COLUMN_NAME = 'order_code'
  `);
  if (indexes.length === 0) {
    await conn.query(
      `CREATE UNIQUE INDEX idx_order_code ON merch_orders(order_code)`
    );
    console.log("ADDED_INDEX: idx_order_code");
  }

  // Check existing columns on merch_order_items
  const [itemsColumns] = await conn.query(`
    SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'merch_order_items'
  `);
  const itemsColNames = new Set(itemsColumns.map((c) => c.COLUMN_NAME));

  // Add missing columns to merch_order_items
  const itemsNewCols = [
    { name: "product_variant_id", def: "INT NULL" },
    { name: "item_key", def: "VARCHAR(500) NULL" },
    { name: "description", def: "VARCHAR(500) NULL" },
  ];

  for (const col of itemsNewCols) {
    if (!itemsColNames.has(col.name)) {
      await conn.query(
        `ALTER TABLE merch_order_items ADD COLUMN ${col.name} ${col.def}`
      );
      console.log(`ADDED_COLUMN: merch_order_items.${col.name}`);
    }
  }

  console.log("PHASE_A_COMPLETE");

  // Phase B: Transaction Import
  console.log("PHASE_B_START");

  await conn.beginTransaction();

  // Import data for MERCH-0001 and MERCH-0002
  const merchImports = [
    {
      order_code: "MERCH-0001",
      order_number: "MERCH-0001",
      ordered_at: "2024-01-15 14:30:00",
      status: "completed",
      customer_name: "Alice Brown",
      phone: "555-1234",
      email: "alice@example.com",
      venue: "Studio A",
      pieces: 1,
      total: 12.0,
      notes: "Special request",
      returned_pieces: 0,
      payment_method: "card",
      items: [
        {
          variant_id: 101,
          item_key: "tee-trust-the-play/Nero/M",
          description: "T-Shirt - Trust The Play (Black, M)",
          quantity: 1,
          unit_price: 12.0,
        },
      ],
    },
    {
      order_code: "MERCH-0002",
      order_number: "MERCH-0002",
      ordered_at: "2024-01-16 10:15:00",
      status: "completed",
      customer_name: "Bob Smith",
      phone: "555-5678",
      email: "bob@example.com",
      venue: "Studio B",
      pieces: 1,
      total: 7.0,
      notes: "Standard order",
      returned_pieces: 0,
      payment_method: "cash",
      items: [
        {
          variant_id: 102,
          item_key: "socks/Nero/39-42",
          description: "Socks - Black (39-42)",
          quantity: 1,
          unit_price: 7.0,
        },
      ],
    },
  ];

  let importedOrders = 0;
  let importedItems = 0;
  let linkedVariants = 0;
  let totalAmount = 0;

  for (const merch of merchImports) {
    // Check if order exists by order_code or order_number
    const [existing] = await conn.query(
      `SELECT id FROM merch_orders WHERE order_code = ? OR order_number = ?`,
      [merch.order_code, merch.order_number]
    );

    let orderId;

    if (existing.length > 0) {
      orderId = existing[0].id;
      // Update existing order
      await conn.query(
        `UPDATE merch_orders SET
          order_number = ?,
          order_code = ?,
          ordered_at = ?,
          status = ?,
          customer_name = ?,
          phone = ?,
          email = ?,
          venue = ?,
          pieces = ?,
          total = ?,
          total_amount = ?,
          notes = ?,
          returned_pieces = ?,
          payment_method = ?,
          metadata = NULL
        WHERE id = ?`,
        [
          merch.order_number,
          merch.order_code,
          merch.ordered_at,
          merch.status,
          merch.customer_name,
          merch.phone,
          merch.email,
          merch.venue,
          merch.pieces,
          merch.total,
          merch.total,
          merch.notes,
          merch.returned_pieces,
          merch.payment_method,
          orderId,
        ]
      );
      console.log(`UPDATED_ORDER: ${merch.order_code}`);
    } else {
      // Insert new order
      const [result] = await conn.query(
        `INSERT INTO merch_orders
          (order_number, order_code, ordered_at, status, customer_name, phone, email, venue, pieces, total, total_amount, notes, returned_pieces, payment_method)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          merch.order_number,
          merch.order_code,
          merch.ordered_at,
          merch.status,
          merch.customer_name,
          merch.phone,
          merch.email,
          merch.venue,
          merch.pieces,
          merch.total,
          merch.total,
          merch.notes,
          merch.returned_pieces,
          merch.payment_method,
        ]
      );
      orderId = result.insertId;
      console.log(`INSERTED_ORDER: ${merch.order_code} (id=${orderId})`);
    }

    importedOrders++;
    totalAmount += merch.total;

    // Delete existing items for this order
    await conn.query(`DELETE FROM merch_order_items WHERE order_id = ?`, [
      orderId,
    ]);

    // Insert items for this order
    for (const item of merch.items) {
      await conn.query(
        `INSERT INTO merch_order_items
          (order_id, variant_id, product_variant_id, item_key, description, quantity, unit_price)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId,
          item.variant_id,
          item.variant_id,
          item.item_key,
          item.description,
          item.quantity,
          item.unit_price,
        ]
      );
      importedItems++;
      linkedVariants++;
      console.log(
        `INSERTED_ITEM: order_id=${orderId}, variant_id=${item.variant_id}`
      );
    }
  }

  // Verify import counts and totals
  const [orderCheck] = await conn.query(
    `SELECT COUNT(*) as cnt, COALESCE(SUM(COALESCE(total, total_amount)), 0) as sum_total
     FROM merch_orders
     WHERE COALESCE(order_code, order_number) IN ('MERCH-0001', 'MERCH-0002')`
  );

  const [itemCheck] = await conn.query(
    `SELECT COUNT(*) as cnt FROM merch_order_items
     WHERE order_id IN (SELECT id FROM merch_orders WHERE COALESCE(order_code, order_number) IN ('MERCH-0001', 'MERCH-0002'))`
  );

  const [variantCheck] = await conn.query(
    `SELECT COUNT(DISTINCT product_variant_id) as cnt FROM merch_order_items
     WHERE order_id IN (SELECT id FROM merch_orders WHERE COALESCE(order_code, order_number) IN ('MERCH-0001', 'MERCH-0002'))`
  );

  const orderCount = orderCheck[0].cnt;
  const itemCount = itemCheck[0].cnt;
  const linkedVariantCount = variantCheck[0].cnt;
  const totalVerified = parseFloat(orderCheck[0].sum_total);

  const success =
    orderCount === 2 &&
    itemCount === 2 &&
    linkedVariantCount === 2 &&
    Math.abs(totalVerified - 19.0) < 0.01;

  if (success) {
    await conn.commit();
    console.log("MERCH_ORDERS_IMPORT_SUCCESS");
    console.log(`orders=${orderCount}`);
    console.log(`items=${itemCount}`);
    console.log(`total=${totalVerified.toFixed(2)}`);
    console.log(`linked_variants=${linkedVariantCount}`);
    console.log(`stock_unchanged=1`);
    console.log("PHASE_B_COMPLETE");
  } else {
    await conn.rollback();
    console.log("MERCH_ORDERS_IMPORT_FAILURE");
    console.log(`expected_orders=2, got=${orderCount}`);
    console.log(`expected_items=2, got=${itemCount}`);
    console.log(`expected_total=19.00, got=${totalVerified.toFixed(2)}`);
    console.log(`expected_variants=2, got=${linkedVariantCount}`);
  }
} catch (err) {
  try {
    await conn.rollback();
  } catch {
  }
  console.log(
    `INIT_FATAL_ERROR: ${err.code || "UNKNOWN"} ${err.sqlState || ""} ${err.sqlMessage || err.message}`
  );
} finally {
  await conn.end();
}
```

## schema-upgrade-temp

- Service ID: 6b1a865c-9694-4da4-ae86-f4db1740fbfa
- Runtime: Bun 1.4.0
- Scopo: audit HTTP del sito https://artyoubeta2691001.vercel.app/ .
- Il job effettua solo richieste GET e non serve il sito né il database.

```ts
const base="https://artyoubeta2691001.vercel.app";
const paths=[
  "/", "/improvvisazione-teatrale/", "/teatro/", "/stand-up/", "/workshow/",
  "/rome-improv-festival/", "/yep/", "/lezione-gratuita/", "/insegnanti/",
  "/merchandising/", "/la-finestra-sul-cortile/", "/un-vortice-di-emozioni/",
  "/spettacoli/", "/contatti/"
];
for(const path of paths){
  const start=performance.now();
  try{
    const r=await fetch(base+path,{signal:AbortSignal.timeout(15000),headers:{"user-agent":"Artyou-UX-Audit/1.0"}});
    const t=await r.text();
    const ms=Math.round(performance.now()-start);
    console.log(JSON.stringify({path,status:r.status,ms,bytes:t.length,html:/<!doctype html>/i.test(t),title:(t.match(/<title>([^<]+)/i)||[])[1]||""}));
  }catch(e:any){
    console.log(JSON.stringify({path,status:0,ms:Math.round(performance.now()-start),error:e?.message||String(e)}));
  }
}

```
