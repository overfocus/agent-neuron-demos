// The cards the demo opens with: a small bakery's website. All made up. `script` is what the scripted workers read, so
// that each thing a board has to survive happens once.
export const WEEK = [
  { title: 'Opening hours on the front page', size: 'S', priority: 5, items: ['Shows today', 'Shows holidays'], script: { flaws: 0 } },
  { title: 'Order a cake online', size: 'L', priority: 8, items: ['Pick a cake', 'Pick a day', 'Write a message', 'Pay on collection', 'Get an email'], script: { flaws: 1 } },
  { title: 'Allergy list', size: 'M', priority: 7, items: ['Every bread', 'Every cake', 'Can be printed'], script: { flaws: 0, trips: true, hangs: 'Every cake' } },
  { title: 'Prices that round properly', size: 'S', priority: 3, items: ['Two decimals'], script: { flaws: 99 } },
  { title: 'Gift cards', size: 'M', priority: 4, items: ['Buy one', 'Use one'], script: { flaws: 0, drops: true } },
];
