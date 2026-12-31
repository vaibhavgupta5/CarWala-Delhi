import type { Words } from './lang.ts';

/**
 * Hindi the way people talk: an English word stays where everybody says it (सेटिंग्स, not समायोजन), written in
 * Devanagari. Names of cars and places stay as they are, and so do the digits. `{names}` in curly brackets
 * are filled in by the game: keep them, in any order.
 */
export const hi: Words = {
  // Every panel.
  Settings: 'सेटिंग्स',
  Back: 'वापस',
  'Back (Esc)': 'वापस (Esc)',
  Resume: 'वापस गेम में',
  'Resume (Esc)': 'वापस गेम में (Esc)',
  Select: 'चुनें',

  // Settings.
  'Saved as you change them': 'बदलते ही सेव हो जाती हैं',
  'Hindi is on this page only, so far': 'हिन्दी अभी सिर्फ़ इसी पेज पर है',

  Graphics: 'ग्राफ़िक्स',
  Quality: 'क्वालिटी',
  'quality|Low': 'लो',
  'quality|Medium': 'मीडियम',
  'quality|High': 'हाई',
  'quality|Ultra': 'अल्ट्रा',
  'Lower this if driving feels jerky': 'गाड़ी अटक-अटक कर चले तो इसे कम करें',
  Edges: 'किनारे',
  'edges|Sharp': 'शार्प',
  'edges|Smooth': 'स्मूद',
  'Smooth is steadier but softer': 'स्मूद में तस्वीर कम झिलमिलाती है, पर थोड़ी धुंधली दिखती है',
  'Keep it smooth': 'गेम को अटकने न दें',
  'Softens the picture when the frame rate drops': 'फ़्रेम रेट गिरे तो तस्वीर थोड़ी धुंधली कर देता है',
  'Show frame rate': 'फ़्रेम रेट दिखाएँ',

  Sound: 'साउंड',
  Volume: 'आवाज़',
  'Menu music': 'मेन्यू का म्यूज़िक',
  Off: 'बंद',
  'The beat on the title screen': 'पहली स्क्रीन पर बजने वाली बीट',
  'Online voices': 'ऑनलाइन आवाज़ें',
  'Only for lines with no recorded voice. Sends that line to Google text-to-speech.':
    'सिर्फ़ उन बातों के लिए जो रिकॉर्ड नहीं हैं। वह लाइन Google के टेक्स्ट-टू-स्पीच को जाती है।',

  Accessibility: 'देखने-सुनने में मदद',
  'Subtitles for NPCs': 'लोगों की बातें लिखकर दिखाएँ',
  'Subtitle size': 'सबटाइटल का साइज़',
  'size|Normal': 'नॉर्मल',
  'size|Large': 'बड़ा',
  'size|Extra large': 'बहुत बड़ा',
  'Colour-blind HUD': 'कलर-ब्लाइंड HUD',
  'Blue and yellow markers': 'नीले और पीले निशान',

  Controller: 'कंट्रोलर',
  Vibration: 'वाइब्रेशन',
  'vibration|Light': 'हल्का',
  'vibration|Normal': 'नॉर्मल',
  'vibration|Strong': 'तेज़',
  'Crashes, landings, kerbs, rough road, wheelspin, ABS, gear changes':
    'टक्कर, कूदकर उतरना, फुटपाथ का किनारा, ख़राब सड़क, घूमते पहिए, ABS, गियर बदलना',

  Driving: 'ड्राइविंग',
  Handling: 'हैंडलिंग',
  'handling|Arcade': 'आर्केड',
  'handling|Simulation': 'सिमुलेशन',
  'handling|Drift': 'ड्रिफ़्ट',
  'Arcade is the easiest to drive': 'आर्केड चलाना सबसे आसान है',
  'Driving help in races': 'रेस में ड्राइविंग की मदद',
  'help|Easy': 'आसान',
  'help|Brakes only': 'सिर्फ़ ब्रेक',
  'Easy slows down for corners and helps you turn': '“आसान” मोड़ से पहले गाड़ी धीमी करता है और मुड़ने में मदद करता है',
  'Rear-view mirror in races': 'रेस में बैक मिरर',
  '{key} switches it while racing': 'रेस के दौरान {key} से चालू-बंद करें',
  'A key': 'एक बटन',

  City: 'शहर',
  'Street language': 'सड़क की ज़बान',
  'street|Clean': 'साफ़-सुथरी',
  'street|Dilli (rude)': 'दिल्ली वाली (बदतमीज़)',
  'street|Full gaali (18+)': 'पूरी गाली (18+)',
  'What NPCs shout when you hit or cut them off': 'टक्कर मारने या रास्ता काटने पर लोग क्या चिल्लाएँ',
  Traffic: 'ट्रैफ़िक',
  Pedestrians: 'पैदल लोग',
  Weather: 'मौसम',
  'weather|Changing': 'बदलता रहे',
  'weather|Clear': 'साफ़',
  'weather|Smog': 'स्मॉग',
  'weather|Dust storm': 'आँधी',
  'weather|Monsoon rain': 'मॉनसून की बारिश',
  'weather|Winter fog': 'सर्दी का कोहरा',
  'Day length': 'दिन कितना लंबा हो',
  'Time stopped': 'समय रुका रहे',
  '{n} min': '{n} मिनट',
  'Real minutes per day': 'गेम का एक दिन असल में कितने मिनट का',

  Cheats: 'चीट्स',
  Money: 'पैसा',
  'You have {money}': 'आपके पास {money} हैं',
  'Add {money}': '{money} जोड़ें',

  'Controls…': 'कंट्रोल्स…',
  'Data & downloads…': 'डेटा और डाउनलोड…',
};
