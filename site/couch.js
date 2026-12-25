const finds = [
  ["Flights", "If a US airline cancels and you don't travel, you're due your money back, not a voucher. Arrive three hours late on a flight covered by EU rules and it can be €250 to €600 each, unless the cause was outside the airline's control.", "transportation.gov/individuals/aviation-consumer-protection/refunds", "US refund rules"],
  ["Medical bills", "US nonprofit hospitals must have a financial assistance policy, and must take applications for at least 240 days after the first bill. People often qualify and never ask.", "cms.gov/initiatives/your-patient-rights/medical-bill-rights/get-help/guides-resources/apply-financial-assistance", "How to apply"],
  ["Old jobs", "The US Labor Department runs a free search for retirement plans you left behind. You sign in and look yourself.", "lostandfound.dol.gov", "Search for an old plan"],
  ["Unclaimed property", "Old accounts, last paychecks and deposits that never reached you go to the state. The state programs say about 1 in 7 people have some.", "missingmoney.com", "Search your name free"],
  ["Double charges", "In the US you have 60 days from the first bill showing a credit card error to dispute it in writing. The card company then has 90 days to settle it.", "consumer.ftc.gov/articles/using-credit-cards-and-disputing-charges", "How to dispute"],
  ["Subscriptions", "The US “click to cancel” rule was thrown out in court in 2025, so quoting it won't help you. Online sellers still have to give you a simple way to stop the charges.", "consumer.ftc.gov", "Consumer advice from the FTC"],
];
const cushions = [...document.querySelectorAll(".c")];
const title = document.getElementById("ft"), text = document.getElementById("fp");
document.getElementById("peek").classList.add("ajar"); // one cushion starts ajar as a hint
function lift(c) {
  document.getElementById("peek").classList.remove("ajar");
  const open = c.getAttribute("aria-pressed") !== "true";
  cushions.forEach((o) => o.setAttribute("aria-pressed", String(o === c && open)));
  if (!open) return;
  const [name, fact, url, label] = finds[c.dataset.i];
  const a = Object.assign(document.createElement("a"), { href: "https://" + url, textContent: label, rel: "noopener" });
  title.textContent = name;
  text.replaceChildren(fact + " ", a);
}
cushions.forEach((c) => {
  c.addEventListener("click", () => lift(c));
  c.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); lift(c); } });
});
