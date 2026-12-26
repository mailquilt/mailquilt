import type { RecipientLocale } from "./recipient-locales.ts";

/** Localized default strings for double opt-in confirmation emails. */
export interface ConfirmationEmailCopy {
  readonly subject: string;
  readonly body: string;
  readonly buttonLabel: string;
  readonly browserLinkHint: string;
}

/** Default double opt-in confirmation email copy for all 50 supported locales. */
export const RECIPIENT_CONFIRMATION_EMAIL_COPY: Readonly<
  Record<RecipientLocale, ConfirmationEmailCopy>
> = {
  af: {
    body: "Bevestig dat jy e-posse van hierdie lys wil ontvang. As jy nie gevra het om aan te sluit nie, kan jy hierdie e-pos ignoreer.",
    browserLinkHint: "Of maak hierdie skakel in jou blaaier oop:",
    buttonLabel: "Bevestig intekening",
    subject: "Bevestig jou intekening",
  },
  ar: {
    body: "يرجى تأكيد رغبتك في تلقي رسائل البريد الإلكتروني من هذه القائمة. إذا لم تطلب الاشتراك، يمكنك تجاهل هذه الرسالة.",
    browserLinkHint: "أو افتح هذا الرابط في المتصفح:",
    buttonLabel: "تأكيد الاشتراك",
    subject: "تأكيد اشتراكك",
  },
  bg: {
    body: "Потвърдете, че желаете да получавате имейли от този списък. Ако не сте искали да се абонирате, можете да игнорирате това писмо.",
    browserLinkHint: "Или отворете тази връзка в браузъра си:",
    buttonLabel: "Потвърдете абонамента",
    subject: "Потвърдете абонамента си",
  },
  bn: {
    body: "নিশ্চিত করুন যে আপনি এই তালিকা থেকে ইমেইল পেতে চান। আপনি যদি যোগ দিতে না চেয়ে থাকেন, তবে এই ইমেইলটি উপেক্ষা করতে পারেন।",
    browserLinkHint: "অথবা আপনার ব্রাউজারে এই লিঙ্কটি খুলুন:",
    buttonLabel: "সাবস্ক্রিপশন নিশ্চিত করুন",
    subject: "আপনার সাবস্ক্রিপশন নিশ্চিত করুন",
  },
  ca: {
    body: "Confirmeu que voleu rebre correus d’aquesta llista. Si no heu demanat subscriure-us-hi, podeu ignorar aquest missatge.",
    browserLinkHint: "O obriu aquest enllaç al navegador:",
    buttonLabel: "Confirma la subscripció",
    subject: "Confirmeu la vostra subscripció",
  },
  cs: {
    body: "Potvrďte, že chcete dostávat e-maily z tohoto seznamu. Pokud jste o přihlášení nežádali, můžete tento e-mail ignorovat.",
    browserLinkHint: "Nebo otevřete tento odkaz v prohlížeči:",
    buttonLabel: "Potvrdit odběr",
    subject: "Potvrďte svůj odběr",
  },
  da: {
    body: "Bekræft, at du vil modtage e-mails fra denne liste. Hvis du ikke har bedt om at tilmelde dig, kan du se bort fra denne e-mail.",
    browserLinkHint: "Eller åbn dette link i din browser:",
    buttonLabel: "Bekræft tilmelding",
    subject: "Bekræft din tilmelding",
  },
  de: {
    body: "Bitte bestätigen Sie, dass Sie E-Mails von dieser Liste erhalten möchten. Falls Sie sich nicht angemeldet haben, können Sie diese E-Mail ignorieren.",
    browserLinkHint: "Oder öffnen Sie diesen Link in Ihrem Browser:",
    buttonLabel: "Anmeldung bestätigen",
    subject: "Bitte bestätigen Sie Ihre Anmeldung",
  },
  el: {
    body: "Επιβεβαιώστε ότι θέλετε να λαμβάνετε email από αυτή τη λίστα. Αν δεν ζητήσατε να εγγραφείτε, μπορείτε να αγνοήσετε αυτό το μήνυμα.",
    browserLinkHint:
      "Ή ανοίξτε αυτόν τον σύνδεσμο στο πρόγραμμα περιήγησής σας:",
    buttonLabel: "Επιβεβαίωση εγγραφής",
    subject: "Επιβεβαιώστε την εγγραφή σας",
  },
  en: {
    body: "Confirm that you want to receive emails from this list. If you didn’t ask to join, you can ignore this email.",
    browserLinkHint: "Or open this link in your browser:",
    buttonLabel: "Confirm subscription",
    subject: "Confirm your subscription",
  },
  es: {
    body: "Confirma que quieres recibir correos de esta lista. Si no solicitaste unirte, puedes ignorar este mensaje.",
    browserLinkHint: "O abre este enlace en tu navegador:",
    buttonLabel: "Confirmar suscripción",
    subject: "Confirma tu suscripción",
  },
  et: {
    body: "Kinnitage, et soovite sellest loendist e-kirju saada. Kui te ei taotlenud liitumist, võite seda e-kirja eirata.",
    browserLinkHint: "Või avage see link oma brauseris:",
    buttonLabel: "Kinnita tellimus",
    subject: "Kinnitage oma tellimus",
  },
  fa: {
    body: "تأیید کنید که می‌خواهید از این فهرست ایمیل دریافت کنید. اگر درخواست عضویت نداده‌اید، می‌توانید این ایمیل را نادیده بگیرید.",
    browserLinkHint: "یا این پیوند را در مرورگر خود باز کنید:",
    buttonLabel: "تأیید اشتراک",
    subject: "اشتراک خود را تأیید کنید",
  },
  fi: {
    body: "Vahvista, että haluat vastaanottaa sähköposteja tältä listalta. Jos et pyytänyt liittymistä, voit jättää tämän viestin huomiotta.",
    browserLinkHint: "Tai avaa tämä linkki selaimessasi:",
    buttonLabel: "Vahvista tilaus",
    subject: "Vahvista tilauksesi",
  },
  fil: {
    body: "Kumpirmahin na gusto mong makatanggap ng mga email mula sa listahang ito. Kung hindi ka nag-sign up, maaari mong balewalain ang email na ito.",
    browserLinkHint: "O buksan ang link na ito sa iyong browser:",
    buttonLabel: "Kumpirmahin ang subscription",
    subject: "Kumpirmahin ang iyong subscription",
  },
  fr: {
    body: "Confirmez que vous souhaitez recevoir des e-mails de cette liste. Si vous n’avez pas demandé à vous inscrire, vous pouvez ignorer cet e-mail.",
    browserLinkHint: "Ou ouvrez ce lien dans votre navigateur :",
    buttonLabel: "Confirmer l’inscription",
    subject: "Confirmez votre inscription",
  },
  "fr-CA": {
    body: "Confirmez que vous souhaitez recevoir des courriels de cette liste. Si vous n’avez pas demandé à vous abonner, vous pouvez ignorer ce courriel.",
    browserLinkHint: "Ou ouvrez ce lien dans votre navigateur :",
    buttonLabel: "Confirmer l’abonnement",
    subject: "Confirmez votre abonnement",
  },
  he: {
    body: "אשרו שברצונכם לקבל הודעות אימייל מרשימה זו. אם לא ביקשתם להצטרף, ניתן להתעלם מהודעה זו.",
    browserLinkHint: "או פתחו קישור זה בדפדפן:",
    buttonLabel: "אישור ההרשמה",
    subject: "אשרו את ההרשמה שלכם",
  },
  hi: {
    body: "पुष्टि करें कि आप इस सूची से ईमेल प्राप्त करना चाहते हैं। यदि आपने जुड़ने का अनुरोध नहीं किया था, तो आप इस ईमेल को अनदेखा कर सकते हैं।",
    browserLinkHint: "या इस लिंक को अपने ब्राउज़र में खोलें:",
    buttonLabel: "सदस्यता की पुष्टि करें",
    subject: "अपनी सदस्यता की पुष्टि करें",
  },
  hr: {
    body: "Potvrdite da želite primati e-poštu s ovog popisa. Ako niste zatražili prijavu, možete zanemariti ovu poruku.",
    browserLinkHint: "Ili otvorite ovu poveznicu u pregledniku:",
    buttonLabel: "Potvrdi pretplatu",
    subject: "Potvrdite svoju pretplatu",
  },
  hu: {
    body: "Erősítse meg, hogy szeretne e-maileket kapni erről a listáról. Ha nem kérte a feliratkozást, figyelmen kívül hagyhatja ezt az üzenetet.",
    browserLinkHint: "Vagy nyissa meg ezt a linket a böngészőjében:",
    buttonLabel: "Feliratkozás megerősítése",
    subject: "Erősítse meg feliratkozását",
  },
  id: {
    body: "Konfirmasikan bahwa Anda ingin menerima email dari daftar ini. Jika Anda tidak meminta untuk bergabung, Anda dapat mengabaikan email ini.",
    browserLinkHint: "Atau buka tautan ini di browser Anda:",
    buttonLabel: "Konfirmasi langganan",
    subject: "Konfirmasi langganan Anda",
  },
  is: {
    body: "Staðfestu að þú viljir fá tölvupóst af þessum lista. Ef þú baðst ekki um að skrá þig geturðu hunsað þennan póst.",
    browserLinkHint: "Eða opnaðu þennan tengil í vafranum þínum:",
    buttonLabel: "Staðfesta áskrift",
    subject: "Staðfestu áskriftina þína",
  },
  it: {
    body: "Conferma di voler ricevere email da questa lista. Se non hai richiesto l’iscrizione, puoi ignorare questo messaggio.",
    browserLinkHint: "Oppure apri questo link nel browser:",
    buttonLabel: "Conferma iscrizione",
    subject: "Conferma la tua iscrizione",
  },
  ja: {
    body: "このリストからのメール受信を希望される場合は確認してください。心当たりがない場合は、このメールを無視してください。",
    browserLinkHint: "またはブラウザで次のリンクを開いてください：",
    buttonLabel: "登録を確認する",
    subject: "メール登録の確認",
  },
  ko: {
    body: "이 목록의 이메일을 받으려면 구독을 확인해 주세요. 직접 신청하지 않으셨다면 이 이메일을 무시하셔도 됩니다.",
    browserLinkHint: "또는 브라우저에서 다음 링크를 여세요:",
    buttonLabel: "구독 확인",
    subject: "구독을 확인해 주세요",
  },
  lt: {
    body: "Patvirtinkite, kad norite gauti el. laiškus iš šio sąrašo. Jei neprašėte prisijungti, galite nepaisyti šio laiško.",
    browserLinkHint: "Arba atidarykite šią nuorodą naršyklėje:",
    buttonLabel: "Patvirtinti prenumeratą",
    subject: "Patvirtinkite savo prenumeratą",
  },
  lv: {
    body: "Apstipriniet, ka vēlaties saņemt e-pastus no šī saraksta. Ja nepieprasījāt pievienošanos, varat šo e-pastu ignorēt.",
    browserLinkHint: "Vai atveriet šo saiti pārlūkprogrammā:",
    buttonLabel: "Apstiprināt abonementu",
    subject: "Apstipriniet savu abonementu",
  },
  mr: {
    body: "तुम्हाला या यादीतून ईमेल मिळवायचे आहेत याची पुष्टी करा. तुम्ही सामील होण्याची विनंती केली नसल्यास, तुम्ही या ईमेलकडे दुर्लक्ष करू शकता.",
    browserLinkHint: "किंवा हा दुवा तुमच्या ब्राउझरमध्ये उघडा:",
    buttonLabel: "सदस्यता निश्चित करा",
    subject: "तुमच्या सदस्यतेची पुष्टी करा",
  },
  ms: {
    body: "Sahkan bahawa anda mahu menerima e-mel daripada senarai ini. Jika anda tidak meminta untuk menyertai, anda boleh mengabaikan e-mel ini.",
    browserLinkHint: "Atau buka pautan ini dalam pelayar anda:",
    buttonLabel: "Sahkan langganan",
    subject: "Sahkan langganan anda",
  },
  nb: {
    body: "Bekreft at du ønsker å motta e-post fra denne listen. Hvis du ikke ba om å bli med, kan du se bort fra denne e-posten.",
    browserLinkHint: "Eller åpne denne lenken i nettleseren din:",
    buttonLabel: "Bekreft abonnement",
    subject: "Bekreft abonnementet ditt",
  },
  nl: {
    body: "Bevestig dat je e-mails van deze lijst wilt ontvangen. Als je je niet hebt aangemeld, kun je deze e-mail negeren.",
    browserLinkHint: "Of open deze link in je browser:",
    buttonLabel: "Inschrijving bevestigen",
    subject: "Bevestig je inschrijving",
  },
  pl: {
    body: "Potwierdź, że chcesz otrzymywać wiadomości z tej listy. Jeśli nie zapisywałeś się, możesz zignorować tego e-maila.",
    browserLinkHint: "Lub otwórz ten link w przeglądarce:",
    buttonLabel: "Potwierdź subskrypcję",
    subject: "Potwierdź swoją subskrypcję",
  },
  pt: {
    body: "Confirme que pretende receber e-mails desta lista. Se não pediu para aderir, pode ignorar este e-mail.",
    browserLinkHint: "Ou abra esta ligação no seu navegador:",
    buttonLabel: "Confirmar subscrição",
    subject: "Confirme a sua subscrição",
  },
  "pt-BR": {
    body: "Confirme que você deseja receber e-mails desta lista. Se você não pediu para participar, pode ignorar este e-mail.",
    browserLinkHint: "Ou abra este link no seu navegador:",
    buttonLabel: "Confirmar inscrição",
    subject: "Confirme sua inscrição",
  },
  ro: {
    body: "Confirmați că doriți să primiți e-mailuri din această listă. Dacă nu ați solicitat abonarea, puteți ignora acest mesaj.",
    browserLinkHint: "Sau deschideți acest link în browser:",
    buttonLabel: "Confirmă abonarea",
    subject: "Confirmați abonarea",
  },
  ru: {
    body: "Подтвердите, что хотите получать письма из этого списка. Если вы не подписывались, просто проигнорируйте это письмо.",
    browserLinkHint: "Или откройте эту ссылку в браузере:",
    buttonLabel: "Подтвердить подписку",
    subject: "Подтвердите подписку",
  },
  sk: {
    body: "Potvrďte, že chcete dostávať e-maily z tohto zoznamu. Ak ste o prihlásenie nežiadali, môžete tento e-mail ignorovať.",
    browserLinkHint: "Alebo otvorte tento odkaz v prehliadači:",
    buttonLabel: "Potvrdiť odber",
    subject: "Potvrďte svoj odber",
  },
  sl: {
    body: "Potrdite, da želite prejemati e-pošto s tega seznama. Če se niste prijavili, lahko to sporočilo prezrete.",
    browserLinkHint: "Ali odprite to povezavo v brskalniku:",
    buttonLabel: "Potrdi naročnino",
    subject: "Potrdite svojo naročnino",
  },
  sr: {
    body: "Потврдите да желите да примате имејлове са ове листе. Ако нисте тражили да се пријавите, можете занемарити овај имејл.",
    browserLinkHint: "Или отворите ову везу у прегледачу:",
    buttonLabel: "Потврди претплату",
    subject: "Потврдите своју претплату",
  },
  sv: {
    body: "Bekräfta att du vill ta emot mejl från den här listan. Om du inte har bett om att gå med kan du ignorera det här mejlet.",
    browserLinkHint: "Eller öppna den här länken i din webbläsare:",
    buttonLabel: "Bekräfta prenumeration",
    subject: "Bekräfta din prenumeration",
  },
  ta: {
    body: "இந்தப் பட்டியலிலிருந்து மின்னஞ்சல்களைப் பெற விரும்புகிறீர்கள் என்பதை உறுதிப்படுத்தவும். நீங்கள் சேரக் கேட்கவில்லை என்றால், இந்த மின்னஞ்சலைப் புறக்கணிக்கலாம்.",
    browserLinkHint: "அல்லது இந்த இணைப்பை உங்கள் உலாவியில் திறக்கவும்:",
    buttonLabel: "சந்தாவை உறுதிப்படுத்தவும்",
    subject: "உங்கள் சந்தாவை உறுதிப்படுத்தவும்",
  },
  te: {
    body: "ఈ జాబితా నుండి ఇమెయిల్‌లను స్వీకరించాలనుకుంటున్నారని నిర్ధారించండి. మీరు చేరమని అడగకపోతే, ఈ ఇమెయిల్‌ను విస్మరించవచ్చు.",
    browserLinkHint: "లేదా ఈ లింక్‌ను మీ బ్రౌజర్‌లో తెరవండి:",
    buttonLabel: "సభ్యత్వాన్ని నిర్ధారించండి",
    subject: "మీ సభ్యత్వాన్ని నిర్ధారించండి",
  },
  th: {
    body: "ยืนยันว่าคุณต้องการรับอีเมลจากรายชื่อนี้ หากคุณไม่ได้ขอสมัครรับข่าวสาร คุณสามารถเพิกเฉยต่ออีเมลนี้ได้",
    browserLinkHint: "หรือเปิดลิงก์นี้ในเบราว์เซอร์ของคุณ:",
    buttonLabel: "ยืนยันการสมัครรับข่าวสาร",
    subject: "ยืนยันการสมัครรับข่าวสารของคุณ",
  },
  tr: {
    body: "Bu listeden e-posta almak istediğinizi onaylayın. Katılmak için talepte bulunmadıysanız bu e-postayı yok sayabilirsiniz.",
    browserLinkHint: "Veya bu bağlantıyı tarayıcınızda açın:",
    buttonLabel: "Aboneliği onayla",
    subject: "Aboneliğinizi onaylayın",
  },
  uk: {
    body: "Підтвердьте, що хочете отримувати листи з цього списку. Якщо ви не підписувалися, просто проігноруйте цей лист.",
    browserLinkHint: "Або відкрийте це посилання у браузері:",
    buttonLabel: "Підтвердити підписку",
    subject: "Підтвердьте свою підписку",
  },
  ur: {
    body: "تصدیق کریں کہ آپ اس فہرست سے ای میلز موصول کرنا چاہتے ہیں۔ اگر آپ نے شامل ہونے کی درخواست نہیں کی تھی، تو آپ اس ای میل کو نظر انداز کر سکتے ہیں۔",
    browserLinkHint: "یا اس لنک کو اپنے براؤزر میں کھولیں:",
    buttonLabel: "سبسکرپشن کی تصدیق کریں",
    subject: "اپنی سبسکرپشن کی تصدیق کریں",
  },
  vi: {
    body: "Xác nhận rằng bạn muốn nhận email từ danh sách này. Nếu bạn không yêu cầu tham gia, bạn có thể bỏ qua email này.",
    browserLinkHint: "Hoặc mở liên kết này trong trình duyệt của bạn:",
    buttonLabel: "Xác nhận đăng ký",
    subject: "Xác nhận đăng ký của bạn",
  },
  "zh-CN": {
    body: "请确认您希望接收来自此列表的邮件。如果您没有申请订阅，可以忽略此邮件。",
    browserLinkHint: "或在浏览器中打开此链接：",
    buttonLabel: "确认订阅",
    subject: "请确认您的订阅",
  },
  "zh-TW": {
    body: "請確認您希望接收來自此清單的郵件。如果您沒有申請訂閱，可以忽略此郵件。",
    browserLinkHint: "或在瀏覽器中開啟此連結：",
    buttonLabel: "確認訂閱",
    subject: "請確認您的訂閱",
  },
};
