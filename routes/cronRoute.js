const express = require("express");
const router = express.Router();
const deactivateExpiredUsers = require("../cron/expiredUserCron");
const { resetMonthlyPaymentStatus } = require("../scheduler/paymentScheduler");
const { checkBillingReminders } = require("../scheduler/billingReminderScheduler");
const { runUpsellBroadcast } = require("../scheduler/upsellBroadcastScheduler");

router.get("/disable-expired-users", async (req, res) => {
  const result = await deactivateExpiredUsers();
  res.json(result);
});

router.get("/reset-payment-status", async (req, res) => {
  const result = await resetMonthlyPaymentStatus();
  res.json(result);
});

router.get("/billing-reminder", async (req, res) => {
  const result = await checkBillingReminders();
  res.json({ success: true, ...result });
});

router.get("/upsell-broadcast", async (req, res) => {
  const dryRun = String(req.query.dryRun || "") === "1" || String(req.query.preview || "") === "1";
  const result = await runUpsellBroadcast(dryRun);
  res.json({ success: true, ...result });
});

router.post("/upsell-broadcast", async (req, res) => {
  const dryRun = !!req.body?.dryRun;
  const result = await runUpsellBroadcast(dryRun);
  res.json({ success: true, ...result });
});

module.exports = router;
