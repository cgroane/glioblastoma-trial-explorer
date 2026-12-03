// Turn `terraform show -json <plan>` into a short Markdown table for the job summary: which resources change
// and how — not attribute values. Readable at a glance, and nothing sensitive lands in a public repo's logs.
//   terraform show -json tfplan | node .github/scripts/plan-summary.mjs "staging"
import { readFileSync } from "node:fs";

const title = process.argv[2] ?? "plan";
const plan = JSON.parse(readFileSync(0, "utf8"));
const ICON = {
  create: "➕ create",
  update: "✏️ update",
  delete: "🗑️ delete",
  replace: "♻️ replace",
  read: "read",
};

const rows = (plan.resource_changes ?? [])
  .map((r) => {
    const a = r.change.actions;
    const action = a.includes("delete") && a.includes("create") ? "replace" : a[0];
    return { address: r.address, action };
  })
  .filter((r) => r.action !== "no-op" && r.action !== "read");

const count = (k) => rows.filter((r) => r.action === k).length;
let md = `### Terraform plan — ${title}\n\n`;
if (!rows.length) md += "No changes. Infrastructure matches the configuration.\n";
else {
  md += `**${count("create")} to create, ${count("update")} to update, ${count("replace")} to replace, ${count("delete")} to delete**\n\n`;
  if (count("delete") || count("replace"))
    md += "> ⚠️ This plan destroys or replaces resources — review before merging.\n\n";
  md += "| Change | Resource |\n|---|---|\n";
  for (const r of rows) md += `| ${ICON[r.action] ?? r.action} | \`${r.address}\` |\n`;
}
process.stdout.write(md);
