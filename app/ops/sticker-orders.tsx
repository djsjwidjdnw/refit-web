// Jon 12-17 Dec #14: the sticker store's orders, newest first (ops_list_sticker_orders, 0110:
// platform operators only). Each shows what was bought, where it goes, the label and tracking, and
// whether the two emails went. Test-mode orders are marked.
export type OpsStickerOrder = {
  id: string;
  created_at: string;
  status: string;
  qty: number;
  total_cents: number;
  shipping_cents: number;
  carrier: string | null;
  service: string | null;
  address: { name?: string; city?: string; state?: string; country?: string } | null;
  email: string;
  tracking_number: string | null;
  tracking_url: string | null;
  label_url: string | null;
  livemode: boolean;
  customer_emailed_at: string | null;
  support_emailed_at: string | null;
  last_error: string | null;
};

const usd = (c: number) => `US$${(c / 100).toFixed(2)}`;

export function StickerOrders({ orders, error }: { orders: OpsStickerOrder[]; error: boolean }) {
  return (
    <section style={{ marginTop: 28 }}>
      <h2 style={{ fontSize: 20, fontWeight: 800, margin: '0 0 8px' }}>Sticker orders</h2>
      {error ? <p style={{ color: 'var(--text-muted)' }}>Not available (the orders table needs migration 0110).</p> : null}
      {!error && !orders.length ? <p style={{ color: 'var(--text-muted)' }}>No orders yet.</p> : null}
      {orders.length ? (
        <div style={{ overflowX: 'auto' }}>
          <table className="ops-orders">
            <thead>
              <tr>
                <th>When</th>
                <th>Status</th>
                <th>Rolls</th>
                <th>Total</th>
                <th>Ship to</th>
                <th>Carrier</th>
                <th>Label, tracking</th>
                <th>Emails</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td>
                    {o.created_at.slice(0, 16).replace('T', ' ')}
                    {o.livemode ? '' : ' (test)'}
                  </td>
                  <td>
                    {o.status.replace(/_/g, ' ')}
                    {o.last_error ? <div style={{ color: 'var(--danger, #b00)', fontSize: 12 }}>{o.last_error}</div> : null}
                  </td>
                  <td>{o.qty}</td>
                  <td>
                    {usd(o.total_cents)}
                    <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>shipping {usd(o.shipping_cents)}</div>
                  </td>
                  <td>
                    {o.address?.name}
                    <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                      {[o.address?.city, o.address?.state, o.address?.country].filter(Boolean).join(', ')} · {o.email}
                    </div>
                  </td>
                  <td>{[o.carrier, o.service].filter(Boolean).join(' ')}</td>
                  <td>
                    {o.label_url ? (
                      <a href={o.label_url} target="_blank" rel="noopener noreferrer">
                        Label PDF
                      </a>
                    ) : (
                      '—'
                    )}
                    {o.tracking_url ? (
                      <div>
                        <a href={o.tracking_url} target="_blank" rel="noopener noreferrer">
                          {o.tracking_number}
                        </a>
                      </div>
                    ) : null}
                  </td>
                  <td>
                    {o.customer_emailed_at ? 'customer ✓' : 'customer —'}
                    <br />
                    {o.support_emailed_at ? 'support ✓' : 'support —'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
