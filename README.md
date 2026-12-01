# Agent Hub

אפליקציית Mac שמריצה צוות של בוטים מבוססי Claude: כל בוט עם תפקיד, זיכרון ופנים משלו. הבוטים עובדים בשבילך עם Gmail, Slack, Drive, יומן, הדפדפן והקבצים שלך, ועונים בצ'אט קצר כמו בוואטסאפ.

האפליקציה רצה על **התוכנית שלך ב‑Claude** (Pro / Max / Team) דרך Claude Code. אין מפתח API ואין שרת חיצוני: הכול רץ על המחשב שלך.

> כל משתמש מקבל אפליקציה ריקה ובונה את הבוטים שלו. ההיסטוריה, הבוטים, ההגדרות והכספת נשמרים רק במחשב שלו ולא נכנסים לגיט.

## מה צריך
- Mac עם שבב Apple (M1 ומעלה), macOS 12 ומעלה
- [Node.js](https://nodejs.org) בגרסה 22 ומעלה
- Claude Code מותקן ומחובר:
  ```bash
  curl -fsSL https://claude.ai/install.sh | bash
  claude        # פעם אחת, כדי להתחבר עם חשבון ה‑Claude שלך
  ```
- (מומלץ) חיבורים פעילים ב‑claude.ai ← Settings ← Connectors (Gmail, Slack, Drive, Calendar…). הבוטים משתמשים באותם חיבורים.
- (לא חובה) התוסף Claude in Chrome, אם רוצים שבוטים יעבדו בדפדפן.

## התקנה
```bash
git clone <כתובת-הריפו> agent-hub
cd agent-hub
./install.sh
```
הסקריפט מתקין את התלויות, בונה את האפליקציה, מעתיק אותה ל‑Applications ופותח אותה. לעדכון לגרסה חדשה מריצים:
```bash
git pull && ./install.sh
```
המידע שלך לא נמחק בעדכון.

## צעדים ראשונים
1. **בונים בוט.** לוחצים על "+ סוכן חדש" במסך הבית ונותנים לו שם, תפקיד במילים פשוטות, מודל ותיקייה. אפשר גם לכתוב ל"ראש מטה" מה אתה צריך, והוא יציע אילו בוטים להקים.
2. **מספרים על עצמך.** בדף "זיכרון ויעדים" יש פרופיל משותף שכל הבוטים קוראים, ושם גם מגדירים יעדים.
3. **מדברים.** לוחצים על בוט, כותבים, והוא עונה. בזמן שהוא עובד, בועת טקסט מעל הפנים שלו מראה מה הוא עושה.
4. **שגרות.** משימות שחוזרות על עצמן (סיכום מיילים בבוקר, דוח שבועי) מתזמנים מדף הבוט או מ"שגרות", ואפשר לבחור לקבל את התוצאה במייל או בסלאק.
5. **קבוצות.** כמה בוטים יכולים לעבוד יחד סביב מטרה משותפת, למשל "להוריד CPA".

## אבטחה ופרטיות
- פעולות רגישות כמו שליחת מייל, שינוי תקציב או מחיקה נעצרות עם כרטיס אישור. אפשר להוסיף כללי "תשאל אותי קודם" במילים שלך.
- סיסמאות ומפתחות נשמרים בכספת שמוצפנת ב‑Keychain, ומוגדר לאילו בוטים מותר לגשת לכל פריט.
- הנתונים נשמרים ב:
  - `~/Library/Application Support/Agent Hub/`: בוטים, שיחות והגדרות
  - `~/AgentHub/`: תיקיות העבודה של הבוטים והפרופיל המשותף

## פיתוח
```bash
npm install
npm run dev     # השרת בלבד, בדפדפן: http://localhost:3131
npm run app     # Electron בלי אריזה
npm run dist    # בונה DMG ואפליקציה לתוך dist/
```
המבנה:
- `server.js`: השרת. מריץ את הבוטים כתהליכי `claude -p`, ומטפל בתזמונים, במסירה ובסנכרון עם סלאק.
- `mcp-bridge.cjs`: הכלים שהבוטים מקבלים מהאפליקציה, כמו העברת משימה, שאלה למשתמש, דשבורד ויעדים.
- `public/`: הממשק (vanilla JS/CSS, בלי שלב build).
- `electron/`: מעטפת ה‑Mac, כולל אייקון בסרגל התפריטים.

האפליקציה חתומה חתימה מקומית בלבד, בלי Apple Developer ID. מי שמוריד DMG מוכן (ולא בונה בעצמו) צריך בפתיחה הראשונה ללחוץ קליק ימני ← Open.

---

### English (short)
Agent Hub is a macOS app (Apple Silicon) that runs a team of Claude-powered bots on **your own Claude plan** via Claude Code (`claude -p`). There are no API keys and no server: everything runs locally and uses your claude.ai connectors.
Requirements: Node 22+, Claude Code installed and logged in. Install with `git clone … && cd agent-hub && ./install.sh`.
Each user starts empty and builds their own bots. Personal data lives in `~/Library/Application Support/Agent Hub` and `~/AgentHub` and is never part of the repo.
