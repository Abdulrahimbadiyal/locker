import express from 'express';
import { verifyWebhook, settleInstalment, stubPaymentsEnabled } from '../services/payments.js';

export function paymentsRouter(db) {
  const r = express.Router();

  // No admin auth: the provider signature is the credential.
  r.post('/webhook', async (req, res) => {
    if (!stubPaymentsEnabled()) return res.status(404).json({ error: 'not found' });
    if (!verifyWebhook(req.body)) return res.status(401).json({ error: 'bad signature' });
    const { instalmentId, status } = req.body;
    if (status !== 'paid') return res.status(400).json({ error: 'unsupported status' });
    const inst = await db.prepare('SELECT * FROM instalments WHERE id=?').get(Number(instalmentId));
    if (!inst) return res.status(404).json({ error: 'no instalment' });
    if (inst.paid_at) return res.json({ ok: true, autoUnlocked: false, alreadyPaid: true });
    const { autoUnlocked } = await settleInstalment(db, inst, { actor: 'payment_webhook' });
    res.json({ ok: true, autoUnlocked });
  });

  return r;
}
