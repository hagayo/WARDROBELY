const site = 'https://hagayo.github.io/WARDROBELY/';
const todayButton = '👔 הלוקים של היום',
  newButton = '✨ לוק חדש',
  addButton = '📷 הוספת פריט',
  closetButton = '👕 הארון שלי',
  purchaseButton = '🛍️ כדאי לקנות?',
  inspireButton = '💡 השראה',
  suitcaseButton = '🧳 מזוודה';
const mainMenu = {
  keyboard: [
    [todayButton, newButton],
    [closetButton, inspireButton],
    [suitcaseButton, purchaseButton],
  ],
  resize_keyboard: true,
  is_persistent: true,
};

const button = (text, callback_data) => ({ text, callback_data });

export { site, todayButton, newButton, addButton, closetButton, purchaseButton, inspireButton, suitcaseButton, mainMenu, button };
