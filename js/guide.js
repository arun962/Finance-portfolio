// The walkthrough: plain-language help for every screen, shown at #guide. Keep it in step with the screens.
// Each section: the screens it explains, what it is for, steps in order, and good-to-know notes.
export const SECTIONS = [
  { id: 'dashboard', icon: 'house', title: 'Home', lead: 'Where you stand today, and what needs doing.', steps: [
    '<b>Net worth</b> is everything you own minus everything you owe. Tap the eye to hide all amounts.',
    'The four tiles show this month: spent, left over, gains, and your next card bill. Tap one for the details.',
    '<b>Needs you</b> is the only list you have to act on: dues, possible double charges, bank fees, missing statements. If something is fine, tap <b>It\'s fine</b> and it goes away.'],
    notes: ['Early in a month, spending is compared with the same days of last month, not the whole month.'] },
  { id: 'add', icon: 'plus', title: 'Add', lead: 'Everything goes in here.', steps: [
    '<b>Pick files:</b> choose all your PDFs together. Bank, card, EPF, NPS, insurance and Groww files are recognised by themselves.',
    'If a PDF is locked, type its password once. You can let this phone remember it.',
    'The first file from a new account shows a preview. Check it and tap <b>Save</b>. After that, files from the same account save by themselves.',
    '<b>Spent or received cash?</b> Type the amount and what it was for.',
    '<b>PDF won\'t read?</b> Copy your bank SMS or the statement text and use <b>Paste</b>.'],
    notes: ['Adding the same statement twice is safe: repeated rows are skipped.', 'Shortcut on Android: open the PDF, tap Share and choose Wealth OS. The app must be on your home screen.', 'Added the wrong file? Tap <b>Undo</b> on the result card.'] },
  { id: 'monthly', icon: 'calendar-days', title: 'Money', lead: 'Where each month\'s money went.', steps: [
    'Use the arrows to change month. Months are kept separate and never added together.',
    'Tap a bank or card at the top to see only that statement. A card shows its own bill period.',
    '<b>What were these for?</b> lists payments without a category. Choose once and every payment to that person follows.',
    'Tap any transaction to change its category. Tap a category to see only its payments.',
    '<b>Set limits</b> gives a category a monthly limit and shows when you pass it.',
    '<b>Where you invested</b> splits what left your bank by kind: mutual funds, shares, NPS, RD, FD. Tap a payment to correct its kind.',
    '<b>Analytics</b> shows every month side by side: spent, invested, left over, and how each is changing.',
    '<b>When will I reach it?</b> on that page takes any amount and gives the month, at the pace you invest now.'],
    notes: ['Card bill payments, transfers between your own accounts and investments are not counted as spending.', 'A refund lowers the spending it belongs to.'] },
  { id: 'holdings', icon: 'trending-up', title: 'Investments', lead: 'What you own and what it has earned.', steps: [
    'Tap any holding for units, cost, gain and transactions.',
    '<b>What your money earned</b> separates market gains, EPF interest and bank interest.',
    'Fund prices update by themselves. Everything else changes when you add a new statement or tap <b>Update balances</b>.'],
    notes: ['A gain shown as "—" means the cost is not known. Tap <b>Edit</b> and fill in <b>Total invested</b>.', 'EPF interest is counted from your oldest passbook. Add earlier years to count more.'] },
  { id: 'sips', icon: 'bell', title: 'Reminders', lead: 'SIPs, card bills, EMIs, premiums and your own reminders.', steps: [
    'Tap <b>+ Reminder</b> for anything else, such as rent or a renewal.',
    'Tap <b>Add to my calendar</b>, open the file that downloads and choose <b>Add all</b>. This is what reminds you when the app is closed.',
    'Payments found in your statements tick themselves off.'],
    notes: ['Calendar events never include amounts. Names are left out unless you turn them on.', 'After adding a new SIP or card, add to the calendar again.'] },
  { id: 'cards', icon: 'credit-card', title: 'Credit cards', lead: 'Which card to use, and when to pay.', steps: [
    'Choose a category and date under <b>Which card should I swipe?</b> to see the best card.',
    'Add the card\'s bill PDF each month to fill in the bill, due date and spending.',
    'Tap <b>Edit</b> and enter your card\'s real reward rates. The ones filled in at first are only examples.'],
    notes: ['Always pay the total due. Paying only the minimum costs about 3 to 4% a month.'] },
  { id: 'year', icon: 'chart-pie', title: 'Year', lead: 'April to March in one page.', steps: [
    'See what came in, what you spent and what you invested, month by month.',
    '<b>Useful at tax time</b> collects bank interest, EPF and premiums paid in the year.',
    '<b>Download transactions</b> saves the year as a spreadsheet file.'],
    notes: ['It covers only the statements you have added. Months without one are listed.'] },
  { id: 'gains', icon: 'coins', title: 'Capital gains', lead: 'How much profit you can take each year without tax.', steps: [
    'In Groww, download your <b>Order history</b> from your first purchase until today, and pick it here.',
    'The top card shows how much of the yearly \u20b91.25 lakh limit is left.',
    '<b>You could book now</b> lists what to sell to use it, counting only units held over 12 months.',
    'If the app asks whether a fund is taxed as equity, check the fund\'s page and answer once.',
    'Sold something elsewhere? Enter that profit too, because it uses the same limit.'],
    notes: ['The limit starts fresh every April. What you don\'t use is lost.', 'If purchases don\'t add up to the units you hold, the app says so and leaves that fund out.', 'It is an estimate. Use your broker\'s capital gains report for your tax return.'] },
  { id: 'planner', icon: 'target', title: 'Goals', lead: 'How much to invest each month for each goal.', steps: [
    'Tap <b>+ Add goal</b> and enter the amount in today\'s money and the year you need it.',
    'Compare <b>Your SIP</b> with <b>SIP needed</b>.',
    'Try amounts in the SIP calculator, and see how far your mix is from your target.'],
    notes: ['Returns are assumptions, not promises.'] },
  { id: 'family', icon: 'umbrella', title: 'Family sheet', lead: 'One page that tells your family what exists and where.', steps: [
    'Fill in the nominee for each account.',
    'Add who to call and where the papers are kept.',
    'Tap <b>Print or save as PDF</b> and give a copy to someone you trust.'],
    notes: ['Never write passwords or PINs on it.'] },
  { id: 'privacy', icon: 'shield-check', title: 'PIN and backup', lead: 'Keep others out, and don\'t lose your data.', steps: [
    '<b>Set a PIN</b> to encrypt everything on this phone.',
    '<b>Set up Drive backup</b> once: choose a password, then <b>Send to Drive</b> takes one tap. Home reminds you after new statements.',
    'New phone? Open this page there, tap <b>I have a backup</b>, pick the file from Drive and type its password.',
    'Laptop? Open this page there, tap <b>I have a backup</b> and choose <b>Just look</b>. Nothing stays on the laptop.'],
    notes: ['Your data is only on this phone. If you lose the phone without a backup, it is gone.', 'If you forget the PIN or the backup password, nobody can recover it.'] },
];

export const FAQ = [
  ['A statement shows 0 or the wrong amount', 'On the Add page, open <b>A statement isn\'t read properly?</b>. It makes a copy with your details hidden that you can send for a fix. Meanwhile, use Paste.'],
  ['Why is my card spending different from my card bill?', 'The bill follows the card\'s own dates, for example the 19th to the 18th, and can include earlier dues and fees. Tap the card in Money to see that period.'],
  ['Why is "Left over" not my bank balance?', 'It is what came in this month minus what you spent and invested. Your balance also has money from earlier months.'],
  ['I marked something paid by mistake', 'Open the SIP, card or policy, tap Edit and correct it. The next statement also corrects bills and balances.'],
  ['Can anyone else see this?', 'No account, no server. Nothing you enter leaves the phone unless you save a backup, a calendar file or a report yourself.'],
  ['The app looks old after an update', 'Close it fully and open it again while online.'],
];

export const WORDS = [
  ['NAV', 'The price of one unit of a fund.'], ['SIP', 'A fixed amount invested every month.'], ['XIRR / yearly return', 'Your return per year, allowing for when each amount went in.'],
  ['Equity and debt', 'Equity is shares: higher growth, bigger swings. Debt is lending: FDs, EPF, bonds.'], ['Expense ratio', 'What a fund charges you each year.'], ['Sum assured', 'What an insurance policy pays out.'],
  ['ULIP', 'Insurance and investment in one policy.'], ['Utilisation', 'How much of your card limit you are using.'], ['Emergency fund', 'About six months of expenses kept where you can reach it quickly.'],
  ['FY', 'Financial year, April to March.'],
];

/** The live tour: each stop opens a real screen and points at one thing on it. `at` is the first of these found. */
export const TOUR = [
  { tab: 'dashboard', at: '.hero', title: 'This is where you stand', text: 'What you own minus what you owe. Tap the eye to hide the amounts.' },
  { tab: 'dashboard', at: '.needs', title: 'Start here each time', text: 'Bills due, odd charges and missing statements. If this is empty, you are done.' },
  { tab: 'add', at: '[data-tour=files]', title: 'Add your statements', text: 'Once a month, pick all your PDFs together. The app sorts out which is which.' },
  { tab: 'monthly', at: '.chips', title: 'See where the money went', text: 'One month at a time, for all accounts or just one. Analytics compares months.' },
  { tab: 'holdings', at: '.hero, .page-head', title: 'See what it has earned', text: 'Funds, EPF, NPS, policies and deposits, with gains and interest.' },
  { tab: 'sips', at: '[data-tour=calendar]', title: 'Get reminded', text: 'Put your due dates in the phone calendar, so you hear about them when the app is closed.' },
  { tab: 'more', at: '.menu', title: 'Everything else is here', text: 'Cards, goals, the year, your PIN and backups. Tap ? on any screen for help with it.' },
];
