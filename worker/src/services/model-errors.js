import { ModelRequestError } from '../integrations/openai.js';

// Only fixed messages and locally constructed field labels reach Telegram.
// Never log or interpolate a provider body, generated text or image reference.
export class StyleError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function styleFailure(stage, error, feature = 'personal-style') {
  let code = 'unexpected',
    message = 'אירעה תקלה פנימית בעיבוד התוצאה.';
  if (error instanceof StyleError) {
    code = error.code;
    message = error.message;
  } else if (error instanceof ModelRequestError) {
    const status = error.httpStatus;
    code = error.code;
    if (code === 'timeout') message = 'זמן ההמתנה לתשובת השירות הסתיים.';
    else if (code === 'network') message = 'החיבור לשירות הבינה נכשל.';
    else if (code === 'response_json')
      message = 'השירות החזיר תשובה שאינה ניתנת לקריאה.';
    else {
      const reasons = {
        insufficient_quota: 'מכסת החשבון אצל ספק הבינה מוצתה.',
        invalid_json_schema: 'השירות דחה את הגדרת מבנה התשובה.',
        invalid_image: 'השירות לא הצליח לקרוא את התמונה.',
        model_not_found: 'המודל המבוקש אינו זמין בחשבון.',
        rate_limit_exceeded: 'השירות הגביל את קצב הבקשות.',
      };
      const fallback = {
        400: 'השירות דחה את הבקשה.',
        401: 'הזדהות מול שירות הבינה נכשלה.',
        403: 'אין לחשבון הרשאה לבקשה זו.',
        413: 'התמונה גדולה מדי עבור השירות.',
        429: 'השירות הגביל את הבקשה. יש לבדוק את הקצב ואת מכסת החשבון.',
      };
      message =
        (reasons[code] ||
          fallback[status] ||
          (status >= 500
            ? 'אירעה תקלה בשירות הבינה.'
            : 'שירות הבינה דחה את הבקשה.')) +
        ' (' +
        status +
        ')';
    }
  }
  console.warn(
    feature,
    JSON.stringify({
      stage,
      code,
      status: error instanceof ModelRequestError ? error.httpStatus : undefined,
    }),
  );
  return message;
}
