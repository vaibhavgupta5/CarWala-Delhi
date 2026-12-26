import type { VoiceProfile } from '../audio/VoiceSynth';
import { VOICE_CLIPS } from './voiceClips';

/**
 * NPC shouts in Hinglish, shown as subtitles and voiced per character: each
 * kind of speaker (auto wala, bus conductor, aunty, kid…) has its own pitch,
 * pace and gravel. Every line, and every woman's form of a line, is
 * pre-recorded from its Devanagari in two Indian Hindi voices (Piper's Pratham
 * and Priyamvada, scripts/voices/build-voices.py; six characters in the HD
 * pack) and played from where the speaker stands. If a clip won't load, it is
 * spoken by Google's web text-to-speech in Hindi (Devanagari text, so it is
 * pronounced as Hindi), pitched per character. When that is off or
 * unreachable, an installed Indian browser voice (hi-IN or en-IN) is used;
 * with none, the line stays a subtitle only. Never a non-Indian voice: an
 * American voice or a formant synth reading Hinglish sounds wrong. Street
 * language has three levels: clean, Dilli (rude) and full gaali (strong
 * abuse, 18+).
 */

export type BarkEvent = 'hit' | 'nearMiss' | 'honkedAt' | 'blocking' | 'pedDodge' | 'pedHit' | 'cowHit' | 'dogHit' | 'thelaHit' | 'chaatHit' | 'wrongWay' | 'fast' | 'smash' | 'fightShout' | 'fightCrowd' | 'fightScatter' | Calm;
/** Said to each other, not shouted at the player: no opener or tag from the road goes on these. */
type Calm = 'greet' | 'bargain' | 'chai' | 'hail' | 'crowd' | 'help';
const CALM = new Set<string>(['greet', 'bargain', 'chai', 'hail', 'crowd', 'help'] satisfies Calm[]);

const CLEAN: Record<BarkEvent, string[]> = {
  hit: ['Arre bhai! Dekh ke chala!', 'Oye! Gaadi hai ya tank?', 'Insurance hai na tere paas?', 'Aankhein ghar pe chhod aaya kya?', 'Kya kar raha hai yaar!'],
  nearMiss: ['Arre arre arre!', 'Baal baal bache!', 'Dhyaan se bhai!', 'Formula One samjha hai kya?'],
  honkedAt: ['Haan haan, jaa raha hoon!', 'Horn mat baja, dikh raha hai!', 'Thoda ruk ja na bhai!', 'Sabko jaldi hai!'],
  blocking: ['Bhai sahab, hatiye zara!', 'Side de do bhai!', 'Beech mein kyun khada hai?', 'Aage badh na!'],
  pedDodge: ['Arre! Footpath pe chalaayega kya?', 'Mummy!', 'Pagal hai kya?', 'Dhire chala bhai!'],
  pedHit: ['Haaye! Meri taang!', 'Police bulaun kya?', 'Arre koi pakdo isko!'],
  cowHit: ['Arre gaay ko mat maar!', 'Pap lagega bhai, pap!', 'Gau mata! Ruk ja!'],
  dogHit: ['Arre kutte ko maar diya!', 'Bechara kutta! Andha hai kya?'],
  thelaHit: ['Mere tamatar! Ruk tu!', 'Saara maal gira diya! Pakdo isko!', 'Paise de mere!'],
  chaatHit: ['Mere golgappe! Saare phod diye!', 'Paani puri ka paani gira diya! Ruk!'],
  wrongWay: ['Ulti side se aa raha hai!', 'One way hai bhai!'],
  fast: ['Itni jaldi kahan hai?', 'Speed dekh iski!'],
  smash: [],
  // Street fights: the two squaring up, the crowd round them, and everyone running when a car comes.
  fightShout: [],
  fightCrowd: ['Police bulaun kya?'],
  fightScatter: ['Arre arre arre!'],
  // People with each other (social.ts); the lines are in MORE.
  greet: [],
  bargain: [],
  chai: [],
  hail: [],
  crowd: ['Police bulaun kya?'],
  help: [],
};

const DILLI: Partial<Record<BarkEvent, string[]>> = {
  hit: ['Abe andhe! Tere baap ki sadak hai kya?', 'Abe saale, dikhta nahi kya?', 'Abe oye, licence khareeda hai kya?', 'Ullu ke patthe, gaadi ruk!'],
  nearMiss: ['Abe marega kya?', 'Abe dimaag kharaab hai kya tera?'],
  honkedAt: ['Abe horn pe baith gaya kya?', 'Haan be, uda ke le ja mujhe!'],
  blocking: ['Abe hat na be!', 'Abe chal na aage, so gaya kya?'],
  pedDodge: ['Abe paagal, footpath pe gaadi?', 'Abe dekh ke, kameene!'],
  pedHit: ['Abe ruk! Tujhe toh main dekhta hoon!'],
  thelaHit: ['Abe ruk saale! Mere tamatar!'],
  fightShout: ['Abe ruk! Tujhe toh main dekhta hoon!', 'Tu jaanta nahi main kaun hoon!', 'Abe tu ruk, abhi bhaiya ko bulata hoon!'],
};


/**
 * Full gaali (18+): the strong road-rage abuse you actually hear in Delhi
 * (behenchod, madarchod, chutiya, bhosdike, harami...). Curated from common
 * usage and Wikipedia's Hindustani profanity article; slurs aimed at groups
 * (caste, religion, region, sexuality, women/sex work, disability) are left out
 * on purpose.
 */
const GAALI: Partial<Record<BarkEvent, string[]>> = {
  hit: ['Abe bhenchod! Andha hai kya?', 'Madarchod, gaadi chalani aati bhi hai?', 'Chutiye! Tere baap ki sadak hai kya?', 'Bhosdike, ruk! Abhi batata hoon!', 'Saale harami, meri gaadi thok di!', 'Teri maa ki aankh! Dekh ke chala!', 'Abe kutte, ab paise kaun dega?', 'Suar ki aulaad! Dent tera baap nikaalega?'],
  nearMiss: ['Abe bhenchod, maarega kya?', 'Chutiya hai kya? Abhi thok deta!', 'Abe lavde, dhyaan kidhar hai?', 'Madarchod, race lagi hai kya?'],
  honkedAt: ['Horn pe baith gaya kya, chutiye?', 'Bhenchod, udd ke jaaun kya?', 'Baja le, baja le, bhosdike!', 'Teri maa ki, ek baar aur baja!'],
  blocking: ['Abe hat na, bhenchod!', 'Saale, beech sadak pe so gaya kya?', 'Chal na aage, gadhe ki aulaad!'],
  pedDodge: ['Abe chutiye, footpath pe gaadi?', 'Madarchod! Maar hi deta abhi!', 'Abe kameene, dheere chala!'],
  pedHit: ['Bhenchod! Meri taang tod di!', 'Pakdo is madarchod ko!', 'Haramkhor! Ruk, police bulata hoon!'],
  cowHit: ['Abe paapi! Gau mata ko thok diya, bhenchod!', 'Narak mein jaayega, saale!'],
  dogHit: ['Abe kutte, kutte ko hi maar diya!', 'Bezubaan ko thok diya, chutiye!'],
  thelaHit: ['Mere tamatar! Bhosdike, paise de!', 'Saara maal gira diya madarchod! Pakdo!'],
  chaatHit: ['Mere golgappe phod diye, bhenchod!'],
  wrongWay: ['Ulti side, chutiye! One way hai!'],
  fast: ['Itni jaldi kya hai, bhenchod?'],
  fightShout: ['Bhosdike, ruk! Abhi batata hoon!', 'Kutte kamine, ruk wahin!'],
};

/** Each line in Devanagari, so Hindi text-to-speech pronounces it as Hindi rather than reading the Roman spelling. */
export const HINDI: Record<string, string> = {
  'Arre bhai! Dekh ke chala!': 'अरे भाई! देख के चला!',
  'Oye! Gaadi hai ya tank?': 'ओए! गाड़ी है या टैंक?',
  'Insurance hai na tere paas?': 'इंश्योरेंस है ना तेरे पास?',
  'Aankhein ghar pe chhod aaya kya?': 'आँखें घर पे छोड़ आया क्या?',
  'Kya kar raha hai yaar!': 'क्या कर रहा है यार!',
  'Arre arre arre!': 'अरे अरे अरे!',
  'Baal baal bache!': 'बाल बाल बचे!',
  'Dhyaan se bhai!': 'ध्यान से भाई!',
  'Formula One samjha hai kya?': 'फ़ॉर्मूला वन समझा है क्या?',
  'Haan haan, jaa raha hoon!': 'हाँ हाँ, जा रहा हूँ!',
  'Horn mat baja, dikh raha hai!': 'हॉर्न मत बजा, दिख रहा है!',
  'Thoda ruk ja na bhai!': 'थोड़ा रुक जा ना भाई!',
  'Sabko jaldi hai!': 'सबको जल्दी है!',
  'Bhai sahab, hatiye zara!': 'भाई साहब, हटिए ज़रा!',
  'Side de do bhai!': 'साइड दे दो भाई!',
  'Beech mein kyun khada hai?': 'बीच में क्यों खड़ा है?',
  'Aage badh na!': 'आगे बढ़ ना!',
  'Arre! Footpath pe chalaayega kya?': 'अरे! फ़ुटपाथ पे चलाएगा क्या?',
  'Mummy!': 'मम्मी!',
  'Pagal hai kya?': 'पागल है क्या?',
  'Dhire chala bhai!': 'धीरे चला भाई!',
  'Haaye! Meri taang!': 'हाय! मेरी टाँग!',
  'Police bulaun kya?': 'पुलिस बुलाऊँ क्या?',
  'Arre koi pakdo isko!': 'अरे कोई पकड़ो इसको!',
  'Arre gaay ko mat maar!': 'अरे गाय को मत मार!',
  'Pap lagega bhai, pap!': 'पाप लगेगा भाई, पाप!',
  'Gau mata! Ruk ja!': 'गौ माता! रुक जा!',
  'Mere tamatar! Ruk tu!': 'मेरे टमाटर! रुक तू!',
  'Arre kutte ko maar diya!': 'अरे कुत्ते को मार दिया!',
  'Bechara kutta! Andha hai kya?': 'बेचारा कुत्ता! अंधा है क्या?',
  'Mere golgappe! Saare phod diye!': 'मेरे गोलगप्पे! सारे फोड़ दिए!',
  'Paani puri ka paani gira diya! Ruk!': 'पानी पूरी का पानी गिरा दिया! रुक!',
  'Saara maal gira diya! Pakdo isko!': 'सारा माल गिरा दिया! पकड़ो इसको!',
  'Paise de mere!': 'पैसे दे मेरे!',
  'Ulti side se aa raha hai!': 'उल्टी साइड से आ रहा है!',
  'One way hai bhai!': 'वन वे है भाई!',
  'Itni jaldi kahan hai?': 'इतनी जल्दी कहाँ है?',
  'Speed dekh iski!': 'स्पीड देख इसकी!',
  'Abe andhe! Tere baap ki sadak hai kya?': 'अबे अंधे! तेरे बाप की सड़क है क्या?',
  'Abe saale, dikhta nahi kya?': 'अबे साले, दिखता नहीं क्या?',
  'Abe oye, licence khareeda hai kya?': 'अबे ओए, लाइसेंस ख़रीदा है क्या?',
  'Ullu ke patthe, gaadi ruk!': 'उल्लू के पट्ठे, गाड़ी रुक!',
  'Abe marega kya?': 'अबे मरेगा क्या?',
  'Abe dimaag kharaab hai kya tera?': 'अबे दिमाग़ ख़राब है क्या तेरा?',
  'Abe horn pe baith gaya kya?': 'अबे हॉर्न पे बैठ गया क्या?',
  'Haan be, uda ke le ja mujhe!': 'हाँ बे, उड़ा के ले जा मुझे!',
  'Abe hat na be!': 'अबे हट ना बे!',
  'Abe chal na aage, so gaya kya?': 'अबे चल ना आगे, सो गया क्या?',
  'Abe paagal, footpath pe gaadi?': 'अबे पागल, फ़ुटपाथ पे गाड़ी?',
  'Abe dekh ke, kameene!': 'अबे देख के, कमीने!',
  'Abe ruk! Tujhe toh main dekhta hoon!': 'अबे रुक! तुझे तो मैं देखता हूँ!',
  'Abe ruk saale! Mere tamatar!': 'अबे रुक साले! मेरे टमाटर!',
  'Abe bhenchod! Andha hai kya?': 'अबे बहनचोद! अंधा है क्या?',
  'Madarchod, gaadi chalani aati bhi hai?': 'मादरचोद, गाड़ी चलानी आती भी है?',
  'Chutiye! Tere baap ki sadak hai kya?': 'चूतिये! तेरे बाप की सड़क है क्या?',
  'Bhosdike, ruk! Abhi batata hoon!': 'भोसड़ीके, रुक! अभी बताता हूँ!',
  'Saale harami, meri gaadi thok di!': 'साले हरामी, मेरी गाड़ी ठोक दी!',
  'Teri maa ki aankh! Dekh ke chala!': 'तेरी माँ की आँख! देख के चला!',
  'Abe kutte, ab paise kaun dega?': 'अबे कुत्ते, अब पैसे कौन देगा?',
  'Suar ki aulaad! Dent tera baap nikaalega?': 'सुअर की औलाद! डेंट तेरा बाप निकालेगा?',
  'Abe bhenchod, maarega kya?': 'अबे बहनचोद, मारेगा क्या?',
  'Chutiya hai kya? Abhi thok deta!': 'चूतिया है क्या? अभी ठोक देता!',
  'Abe lavde, dhyaan kidhar hai?': 'अबे लवड़े, ध्यान किधर है?',
  'Madarchod, race lagi hai kya?': 'मादरचोद, रेस लगी है क्या?',
  'Horn pe baith gaya kya, chutiye?': 'हॉर्न पे बैठ गया क्या, चूतिये?',
  'Bhenchod, udd ke jaaun kya?': 'बहनचोद, उड़ के जाऊँ क्या?',
  'Baja le, baja le, bhosdike!': 'बजा ले, बजा ले, भोसड़ीके!',
  'Teri maa ki, ek baar aur baja!': 'तेरी माँ की, एक बार और बजा!',
  'Abe hat na, bhenchod!': 'अबे हट ना, बहनचोद!',
  'Saale, beech sadak pe so gaya kya?': 'साले, बीच सड़क पे सो गया क्या?',
  'Chal na aage, gadhe ki aulaad!': 'चल ना आगे, गधे की औलाद!',
  'Abe chutiye, footpath pe gaadi?': 'अबे चूतिये, फ़ुटपाथ पे गाड़ी?',
  'Madarchod! Maar hi deta abhi!': 'मादरचोद! मार ही देता अभी!',
  'Abe kameene, dheere chala!': 'अबे कमीने, धीरे चला!',
  'Bhenchod! Meri taang tod di!': 'बहनचोद! मेरी टाँग तोड़ दी!',
  'Pakdo is madarchod ko!': 'पकड़ो इस मादरचोद को!',
  'Haramkhor! Ruk, police bulata hoon!': 'हरामखोर! रुक, पुलिस बुलाता हूँ!',
  'Abe paapi! Gau mata ko thok diya, bhenchod!': 'अबे पापी! गौ माता को ठोक दिया, बहनचोद!',
  'Narak mein jaayega, saale!': 'नरक में जाएगा, साले!',
  'Abe kutte, kutte ko hi maar diya!': 'अबे कुत्ते, कुत्ते को ही मार दिया!',
  'Bezubaan ko thok diya, chutiye!': 'बेज़ुबान को ठोक दिया, चूतिये!',
  'Mere tamatar! Bhosdike, paise de!': 'मेरे टमाटर! भोसड़ीके, पैसे दे!',
  'Saara maal gira diya madarchod! Pakdo!': 'सारा माल गिरा दिया मादरचोद! पकड़ो!',
  'Mere golgappe phod diye, bhenchod!': 'मेरे गोलगप्पे फोड़ दिए, बहनचोद!',
  'Ulti side, chutiye! One way hai!': 'उल्टी साइड, चूतिये! वन वे है!',
  'Itni jaldi kya hai, bhenchod?': 'इतनी जल्दी क्या है, बहनचोद?',
};

/**
 * More lines, [Roman, Devanagari] pairs, merged into the tables above at load
 * (so every line has its Hindi for text-to-speech). Grouped by level.
 */
type Pair = [string, string];
const MORE: Record<'clean' | 'dilli' | 'gaali', Partial<Record<BarkEvent, Pair[]>>> = {
  clean: {
    hit: [
      ['Mera bumper! Abhi naya lagwaya tha!', 'मेरा बम्पर! अभी नया लगवाया था!'],
      ['Gaadi chalana seekh ke aa pehle!', 'गाड़ी चलाना सीख के आ पहले!'],
      ['Kisne diya isko licence?', 'किसने दिया इसको लाइसेंस?'],
      ['Ab kharcha kaun dega, haan?', 'अब ख़र्चा कौन देगा, हाँ?'],
      ['Number note kar lo iska!', 'नंबर नोट कर लो इसका!'],
      ['Mobile pe laga tha kya?', 'मोबाइल पे लगा था क्या?'],
      ['Dhakka maar ke bhaag raha hai!', 'धक्का मार के भाग रहा है!'],
      ['Arre meri side mirror!', 'अरे मेरी साइड मिरर!'],
    ],
    nearMiss: [
      ['Bas ek inch se bacha!', 'बस एक इंच से बचा!'],
      ['Upar wale ne bacha liya!', 'ऊपर वाले ने बचा लिया!'],
      ['Ye log kahan se aate hain?', 'ये लोग कहाँ से आते हैं?'],
      ['Dil mooh mein aa gaya!', 'दिल मुँह में आ गया!'],
      ['Hawa mein uda dega kya?', 'हवा में उड़ा देगा क्या?'],
    ],
    honkedAt: [
      ['Jagah hai toh nikal ja!', 'जगह है तो निकल जा!'],
      ['Aage jam hai, dikhta nahi?', 'आगे जाम है, दिखता नहीं?'],
      ['Horn se gaadi nahi udegi!', 'हॉर्न से गाड़ी नहीं उड़ेगी!'],
      ['Shaadi mein der ho rahi hai kya?', 'शादी में देर हो रही है क्या?'],
      ['Kaan phaad dega kya?', 'कान फाड़ देगा क्या?'],
    ],
    blocking: [
      ['Raasta tumhare baap ka hai kya?', 'रास्ता तुम्हारे बाप का है क्या?'],
      ['Thoda toh hilo bhai!', 'थोड़ा तो हिलो भाई!'],
      ['Yahan parking hai kya?', 'यहाँ पार्किंग है क्या?'],
      ['Kab tak khade rahoge?', 'कब तक खड़े रहोगे?'],
    ],
    pedDodge: [
      ['Bachche saath hain, dheere!', 'बच्चे साथ हैं, धीरे!'],
      ['Zebra crossing dikhti nahi?', 'ज़ेबरा क्रॉसिंग दिखती नहीं?'],
      ['Haaye Ram! Abhi kuchal deta!', 'हाय राम! अभी कुचल देता!'],
      ['Sabzi le ke ja rahi thi main!', 'सब्ज़ी ले के जा रही थी मैं!'],
    ],
    pedHit: [
      ['Haddi tod di meri!', 'हड्डी तोड़ दी मेरी!'],
      ['Hospital kaun le jaayega?', 'हॉस्पिटल कौन ले जाएगा?'],
      ['Bhaag mat, ruk!', 'भाग मत, रुक!'],
    ],
    cowHit: [
      ['Gau mata ka shraap lagega!', 'गौ माता का श्राप लगेगा!'],
      ['Gaay ko chot lagi toh dekh lena!', 'गाय को चोट लगी तो देख लेना!'],
    ],
    dogHit: [['Kutte ne kya bigaada tha?', 'कुत्ते ने क्या बिगाड़ा था?']],
    thelaHit: [
      ['Poore din ki kamaai gayi!', 'पूरे दिन की कमाई गई!'],
      ['Ek kilo bhi nahi bacha!', 'एक किलो भी नहीं बचा!'],
    ],
    chaatHit: [['Tikki gir gayi, ab kya bechun?', 'टिक्की गिर गई, अब क्या बेचूँ?']],
    wrongWay: [
      ['Challan katega, dekhna!', 'चालान कटेगा, देखना!'],
      ['Seedha thane le jaaunga!', 'सीधा थाने ले जाऊँगा!'],
    ],
    fast: [
      ['Rocket hai kya?', 'रॉकेट है क्या?'],
      ['Speed breaker bhi nahi dikha?', 'स्पीड ब्रेकर भी नहीं दिखा?'],
      ['Gali hai, highway nahi!', 'गली है, हाईवे नहीं!'],
    ],
    fightShout: [
      ['Haath mat laga mujhe!', 'हाथ मत लगा मुझे!'],
      ['Zubaan sambhaal ke baat kar!', 'ज़ुबान संभाल के बात कर!'],
      ['Peeche hat, peeche!', 'पीछे हट, पीछे!'],
      ['Galti teri thi, meri nahi!', 'ग़लती तेरी थी, मेरी नहीं!'],
      ['Aukaat mein reh!', 'औकात में रह!'],
      ['Dhakka kisko maara?', 'धक्का किसको मारा?'],
    ],
    fightCrowd: [
      ['Arre chhodo, chhodo!', 'अरे छोड़ो, छोड़ो!'],
      ['Bhai jaane do, jaane do!', 'भाई जाने दो, जाने दो!'],
      ['Koi chhudao inko!', 'कोई छुड़ाओ इनको!'],
      ['Video bana, video!', 'वीडियो बना, वीडियो!'],
      ['Shaant ho jao bhai!', 'शांत हो जाओ भाई!'],
      ['Yeh roz ka hai inka!', 'यह रोज़ का है इनका!'],
    ],
    fightScatter: [
      ['Bhaago, gaadi aa rahi hai!', 'भागो, गाड़ी आ रही है!'],
      ['Hato, hato, side ho jao!', 'हटो, हटो, साइड हो जाओ!'],
    ],
    smash: [
      ['Khamba hi gira diya!', 'खंभा ही गिरा दिया!'],
      ['Ab poore mohalle ki bijli gayi!', 'अब पूरे मोहल्ले की बिजली गई!'],
      ['Arre, light ka khamba!', 'अरे, लाइट का खंभा!'],
      ['Ped ko bhi nahi chhoda!', 'पेड़ को भी नहीं छोड़ा!'],
      ['Sarkari maal hai, bharna padega!', 'सरकारी माल है, भरना पड़ेगा!'],
      ['Koi current mein na aa jaaye!', 'कोई करंट में न आ जाए!'],
    ],
    greet: [
      ['Namaste ji, kaise hain?', 'नमस्ते जी, कैसे हैं?'],
      ['Aur batao, sab badhiya?', 'और बताओ, सब बढ़िया?'],
      ['Bade din baad mile!', 'बड़े दिन बाद मिले!'],
      ['Ghar pe sab theek?', 'घर पे सब ठीक?'],
    ],
    bargain: [
      ['Bhaiya, thoda kam karo na!', 'भैया, थोड़ा कम करो ना!'],
      ['Itna mehenga? Rehne do!', 'इतना महँगा? रहने दो!'],
      ['Aakhri daam batao!', 'आख़िरी दाम बताओ!'],
      ['Isse kam nahi hoga ji!', 'इससे कम नहीं होगा जी!'],
      ['Achha chalo, aadha aadha!', 'अच्छा चलो, आधा आधा!'],
    ],
    chai: [
      ['Bhaiya, ek cutting!', 'भैया, एक कटिंग!'],
      ['Do chai, cheeni kam!', 'दो चाय, चीनी कम!'],
      ['Adrak wali banana!', 'अदरक वाली बनाना!'],
    ],
    hail: [
      ['Auto! Khaali hai kya?', 'ऑटो! ख़ाली है क्या?'],
      ['Meter se chaloge?', 'मीटर से चलोगे?'],
      ['Itna? Meter se chalo na!', 'इतना? मीटर से चलो ना!'],
    ],
    crowd: [
      ['Kya hua, kya hua?', 'क्या हुआ, क्या हुआ?'],
      ['Ambulance bulao koi!', 'एम्बुलेंस बुलाओ कोई!'],
      ['Number note karo gaadi ka!', 'नंबर नोट करो गाड़ी का!'],
    ],
    help: [
      ['Utho bhai, aaram se!', 'उठो भाई, आराम से!'],
      ['Zyada lagi toh nahi?', 'ज़्यादा लगी तो नहीं?'],
      ['Haath do, haath do!', 'हाथ दो, हाथ दो!'],
    ],
  },
  dilli: {
    hit: [
      ['Abe tu ruk, abhi bhaiya ko bulata hoon!', 'अबे तू रुक, अभी भैया को बुलाता हूँ!'],
      ['Abe ghonchu, brake kahan hai?', 'अबे घोंचू, ब्रेक कहाँ है?'],
      ['Tu jaanta nahi main kaun hoon!', 'तू जानता नहीं मैं कौन हूँ!'],
    ],
    nearMiss: [
      ['Abe hero, filmy mat ban!', 'अबे हीरो, फ़िल्मी मत बन!'],
      ['Abe nautanki, dekh ke!', 'अबे नौटंकी, देख के!'],
    ],
    honkedAt: [['Abe baja mat, sar dard ho gaya!', 'अबे बजा मत, सर दर्द हो गया!']],
    blocking: [['Abe gadhe, side le!', 'अबे गधे, साइड ले!']],
    fast: [['Abe Schumacher ki aulaad!', 'अबे शूमाकर की औलाद!']],
    fightShout: [
      ['Abe aankh dikhata hai?', 'अबे आँख दिखाता है?'],
      ['Ek laga dunga, seedha ho jaayega!', 'एक लगा दूँगा, सीधा हो जाएगा!'],
      ['Abe chal nikal, hero!', 'अबे चल निकल, हीरो!'],
    ],
    fightCrowd: [
      ['Abe maar na, dekh kya raha hai!', 'अबे मार ना, देख क्या रहा है!'],
      ['Abe chhod de yaar, kyun panga le raha hai?', 'अबे छोड़ दे यार, क्यों पंगा ले रहा है?'],
    ],
    fightScatter: [['Abe bhaag!', 'अबे भाग!']],
    smash: [
      ['Abe khamba tod diya, ab bharega kaun?', 'अबे खंभा तोड़ दिया, अब भरेगा कौन?'],
      ['Abe tu insaan hai ya bulldozer?', 'अबे तू इंसान है या बुलडोज़र?'],
    ],
  },
  gaali: {
    hit: [
      ['Bhenchod, nikal gaadi se bahar!', 'बहनचोद, निकल गाड़ी से बाहर!'],
      ['Chutiye, EMI tera baap bharega?', 'चूतिये, ईएमआई तेरा बाप भरेगा?'],
      ['Abe lavde, aankhein ghar pe bhool aaya kya?', 'अबे लौड़े, आँखें घर पे भूल आया क्या?'],
      ['Bhosdike, bumper ka paisa kaun dega?', 'भोसड़ीके, बंपर का पैसा कौन देगा?'],
      ['Madarchod, licence kya lottery mein mila tha?', 'मादरचोद, लाइसेंस क्या लॉटरी में मिला था?'],
      ['Behen ke laude, gaadi side mein laga!', 'बहन के लौड़े, गाड़ी साइड में लगा!'],
      ['Ullu ke patthe, scratch daal diya!', 'उल्लू के पट्ठे, स्क्रैच डाल दिया!'],
      ['Kutte kamine, ruk wahin!', 'कुत्ते कमीने, रुक वहीं!'],
      ['Teri maa ka bhosda! Nayi gaadi thi meri!', 'तेरी माँ का भोसड़ा! नई गाड़ी थी मेरी!'],
    ],
    nearMiss: [
      ['Bhosdike, abhi upar pahuncha deta!', 'भोसड़ीके, अभी ऊपर पहुँचा देता!'],
      ['Abe jhaatu, abhi seedha upar bhejta!', 'अबे झाटू, अभी सीधा ऊपर भेजता!'],
      ['Chutmarike, dhyaan sadak pe rakh!', 'चूतमारीके, ध्यान सड़क पे रख!'],
      ['Bhenchod, ek inch se bacha hoon!', 'बहनचोद, एक इंच से बचा हूँ!'],
      ['Saale lodu, mirror toh dekh le!', 'साले लोडू, मिरर तो देख ले!'],
    ],
    honkedAt: [
      ['Horn gaand mein daal le, bhenchod!', 'हॉर्न गांड में डाल ले, बहनचोद!'],
      ['Horn bajaake kya ukhaad lega, bhosdike?', 'हॉर्न बजाके क्या उखाड़ लेगा, भोसड़ीके?'],
      ['Madarchod, jaam maine lagaya hai kya?', 'मादरचोद, जाम मैंने लगाया है क्या?'],
      ['Chutiye, horn se gaadi udegi kya?', 'चूतिये, हॉर्न से गाड़ी उड़ेगी क्या?'],
    ],
    blocking: [
      ['Abe lavde, signal hara hai, chal!', 'अबे लौड़े, सिग्नल हरा है, चल!'],
      ['Bhenchod, parking tere baap ki hai kya?', 'बहनचोद, पार्किंग तेरे बाप की है क्या?'],
      ['Hat ja chutiye, peeche line lagi hai!', 'हट जा चूतिये, पीछे लाइन लगी है!'],
    ],
    pedDodge: [
      ['Bhosdike, footpath bhi nahi chhoda!', 'भोसड़ीके, फुटपाथ भी नहीं छोड़ा!'],
      ['Abe harami, bachche saath hain mere!', 'अबे हरामी, बच्चे साथ हैं मेरे!'],
      ['Teri maa ki, chalne bhi nahi dega kya?', 'तेरी माँ की, चलने भी नहीं देगा क्या?'],
    ],
    pedHit: [
      ['Maar daala bhenchod! Koi pakdo isko!', 'मार डाला बहनचोद! कोई पकड़ो इसको!'],
      ['Madarchod, haddi tod di meri!', 'मादरचोद, हड्डी तोड़ दी मेरी!'],
      ['Ruk saale kamine, number note kar liya!', 'रुक साले कमीने, नंबर नोट कर लिया!'],
    ],
    cowHit: [['Bhenchod, gaay ko maara? Paap lagega tujhe!', 'बहनचोद, गाय को मारा? पाप लगेगा तुझे!']],
    fightShout: [
      ['Bhenchod, haath lagake dikha!', 'बहनचोद, हाथ लगाके दिखा!'],
      ['Madarchod, aaj tu gaya!', 'मादरचोद, आज तू गया!'],
    ],
    fightCrowd: [['Maar saale ko, bhenchod!', 'मार साले को, बहनचोद!']],
    dogHit: [['Bhosdike, kutte ne kya bigaada tera?', 'भोसड़ीके, कुत्ते ने क्या बिगाड़ा तेरा?']],
    thelaHit: [
      ['Madarchod, saari sabzi sadak pe! Bharpaai kar!', 'मादरचोद, सारी सब्ज़ी सड़क पे! भरपाई कर!'],
      ['Behen ke laude, mera thela palat diya!', 'बहन के लौड़े, मेरा ठेला पलट दिया!'],
    ],
    chaatHit: [['Chutiye, poori chaat ki plate gira di!', 'चूतिये, पूरी चाट की प्लेट गिरा दी!']],
    wrongWay: [
      ['Bhenchod, ulta kyun aa raha hai?', 'बहनचोद, उल्टा क्यों आ रहा है?'],
      ['Abe lavde, ye one way hai, padhna nahi aata?', 'अबे लौड़े, ये वन वे है, पढ़ना नहीं आता?'],
    ],
    fast: [
      ['Madarchod, plane udaa raha hai kya?', 'मादरचोद, प्लेन उड़ा रहा है क्या?'],
      ['Bhosdike, Formula One samajh rakha hai?', 'भोसड़ीके, फ़ॉर्मूला वन समझ रखा है?'],
      ['Dheere chala madarchod, bachche khel rahe hain!', 'धीरे चला मादरचोद, बच्चे खेल रहे हैं!'],
    ],
    smash: [
      ['Bhenchod, khamba hi tod diya!', 'बहनचोद, खंभा ही तोड़ दिया!'],
      ['Chutiye, ab andhere mein marenge sab!', 'चूतिये, अब अंधेरे में मरेंगे सब!'],
      ['Teri maa ki, dukaan ka board gira diya!', 'तेरी माँ की, दुकान का बोर्ड गिरा दिया!'],
      ['Saale harami, sarkari maal tod diya!', 'साले हरामी, सरकारी माल तोड़ दिया!'],
    ],
  },
};
for (const [level, table] of [['clean', CLEAN], ['dilli', DILLI], ['gaali', GAALI]] as const) {
  for (const [ev, list] of Object.entries(MORE[level]) as [BarkEvent, Pair[]][]) {
    const t = table as Partial<Record<BarkEvent, string[]>>;
    t[ev] = [...(t[ev] ?? []), ...list.map(([r]) => r)];
    for (const [r, d] of list) HINDI[r] = d;
  }
}

/** Interjections that can open a line, and tags that can close one (Roman, Devanagari). */
const OPEN: Record<'clean' | 'dilli' | 'gaali', Pair[]> = {
  clean: [['Arre', 'अरे'], ['Oye', 'ओए'], ['Arre yaar', 'अरे यार'], ['Haaye', 'हाय'], ['Hey Bhagwan', 'हे भगवान'], ['Uff', 'उफ़'], ['O bhaisaab', 'ओ भाईसाब'], ['Hello', 'हेलो']],
  dilli: [['Abe', 'अबे'], ['Abe oye', 'अबे ओए'], ['Oye hero', 'ओए हीरो'], ['Abe sun', 'अबे सुन']],
  gaali: [['Abe bhenchod', 'अबे बहनचोद'], ['Teri maa ki', 'तेरी माँ की'], ['Abe chutiye', 'अबे चूतिये'], ['Abe lavde', 'अबे लौड़े'], ['Abe bhosdike', 'अबे भोसड़ीके'], ['Behen ke laude', 'बहन के लौड़े']],
};
const TAG: Record<'clean' | 'dilli' | 'gaali', Pair[]> = {
  clean: [['Samjhe?', 'समझे?'], ['Hadd hai!', 'हद है!'], ['Kamaal hai!', 'कमाल है!'], ['Roz ka drama hai!', 'रोज़ का ड्रामा है!'], ['Dilli hai bhai, Dilli!', 'दिल्ली है भाई, दिल्ली!']],
  dilli: [['Pagal kahin ka!', 'पागल कहीं का!'], ['Chal nikal!', 'चल निकल!'], ['Bada aaya!', 'बड़ा आया!']],
  gaali: [['Bhosdike!', 'भोसड़ीके!'], ['Saala harami!', 'साला हरामी!'], ['Chutiya saala!', 'चूतिया साला!'], ['Kutte kamine!', 'कुत्ते कमीने!'], ['Bhenchod!', 'बहनचोद!']],
};

interface Character {
  name: string;
  voice: VoiceProfile;
}

const m = (f0: number, rate: number, rough: number): VoiceProfile => ({ f0, formant: 1, rate, rough, gender: 'm' });
const fem = (f0: number, rate: number, rough = 0.05): VoiceProfile => ({ f0, formant: 1.17, rate, rough, gender: 'f' });

/** Verb endings that change when a woman speaks: "main dekhta hoon" becomes "main dekhti hoon". */
const FEM_SPEAKER: [RegExp, string][] = [
  [/\b(\w+)ta (hoon|hu)\b/g, '$1ti $2'],
  [/\braha (hoon|hu)\b/g, 'rahi $1'],
  [/\bdunga\b/g, 'dungi'],
  [/ता हूँ/g, 'ती हूँ'],
  [/रहा हूँ/g, 'रही हूँ'],
  [/दूँगा/g, 'दूँगी'],
];
/** And when she's shouting at another woman (the women's street fights). */
const FEM_LISTENER: [RegExp, string][] = [
  [/\bjaanta nahi\b/g, 'jaanti nahi'],
  [/\bdikhata hai\b/g, 'dikhati hai'],
  [/\bseedha ho jaayega\b/g, 'seedhi ho jaayegi'],
  [/\bhero\b/g, 'heroine'],
  [/\bBada aaya\b/g, 'Badi aayi'],
  [/\bkahin ka\b/g, 'kahin ki'],
  [/\bKutte kamine\b/g, 'Kutiya kamini'],
  [/जानता नहीं/g, 'जानती नहीं'],
  [/दिखाता है/g, 'दिखाती है'],
  [/सीधा हो जाएगा/g, 'सीधी हो जाएगी'],
  [/हीरो/g, 'हीरोइन'],
  [/बड़ा आया/g, 'बड़ी आई'],
  [/कहीं का/g, 'कहीं की'],
  [/कुत्ते कमीने/g, 'कुतिया कमीनी'],
];
/** A line (Roman and Devanagari) as a woman says it, optionally to another woman. */
export function feminine(line: string, hindi: string, toHer: boolean): [string, string] {
  const rules = toHer ? [...FEM_SPEAKER, ...FEM_LISTENER] : FEM_SPEAKER;
  for (const [re, to] of rules) {
    line = line.replace(re, to);
    hindi = hindi.replace(re, to);
  }
  return [line, hindi];
}

/** Who shouts, by NPC kind; several kinds pick one of a few characters. */
const CHARACTERS: Record<string, Character[]> = {
  car: [{ name: 'Driver', voice: m(108, 1.0, 0.15) }, { name: 'Madam ji', voice: fem(205, 1.05) }],
  taxi: [{ name: 'Taxi driver', voice: m(115, 1.1, 0.25) }],
  hatch: [{ name: 'Driver', voice: m(118, 1.05, 0.1) }, { name: 'Madam ji', voice: fem(215, 1.1) }],
  suv: [{ name: 'Bhaiya ji', voice: m(96, 0.95, 0.3) }],
  mpv: [{ name: 'Cab driver', voice: m(112, 1.05, 0.2) }, { name: 'Family uncle', voice: m(100, 0.95, 0.25) }],
  van: [{ name: 'Van wala', voice: m(124, 1.15, 0.3) }, { name: 'School van uncle', voice: m(102, 1.0, 0.25) }],
  auto: [{ name: 'Auto wala', voice: m(124, 1.25, 0.3) }],
  erick: [{ name: 'E-rickshaw wala', voice: m(118, 1.15, 0.2) }],
  bus: [{ name: 'Bus conductor', voice: m(96, 1.15, 0.45) }],
  tempo: [{ name: 'Tempo wala', voice: m(100, 1.05, 0.5) }],
  bike: [{ name: 'Bike wala', voice: m(132, 1.2, 0.1) }],
  cyclerick: [{ name: 'Rickshaw wala chacha', voice: m(112, 0.92, 0.35) }],
  thela: [{ name: 'Thelawala', voice: m(110, 1.15, 0.35) }],
  brawler: [{ name: 'Bhaiya ji', voice: m(100, 1.15, 0.4) }, { name: 'Ladka', voice: m(126, 1.2, 0.2) }, { name: 'Uncle ji', voice: m(94, 1.05, 0.45) }],
  // Women in a street fight: lower and rougher than the street's Aunty and Didi, shouting.
  brawlerF: [{ name: 'Aunty ji', voice: fem(196, 1.15, 0.22) }, { name: 'Didi', voice: fem(214, 1.2, 0.15) }, { name: 'Bhabhi ji', voice: fem(205, 1.12, 0.18) }],
  // The same women squaring up to a man (or ranting at the player): only her own verbs change.
  brawlerFM: [{ name: 'Aunty ji', voice: fem(196, 1.15, 0.22) }, { name: 'Didi', voice: fem(214, 1.2, 0.15) }, { name: 'Bhabhi ji', voice: fem(205, 1.12, 0.18) }],
  ped: [
    { name: 'Aunty', voice: fem(212, 1.12, 0.08) },
    { name: 'Uncle ji', voice: m(98, 0.95, 0.3) },
    { name: 'Chhotu', voice: { f0: 295, formant: 1.3, rate: 1.25, rough: 0, gender: 'f' } },
    { name: 'College wala', voice: m(128, 1.15, 0.05) },
    { name: 'Didi', voice: fem(228, 1.1) },
  ],
  lady: [{ name: 'Aunty', voice: fem(212, 1.05, 0.06) }, { name: 'Didi', voice: fem(228, 1.05) }],
  gent: [{ name: 'Uncle ji', voice: m(98, 0.95, 0.25) }, { name: 'Bhaiya', voice: m(120, 1.05, 0.1) }],
  cow: [{ name: 'Passer-by', voice: m(120, 1.05, 0.1) }, { name: 'Aunty', voice: fem(215, 1.1) }],
  dog: [{ name: 'Passer-by', voice: m(126, 1.1, 0.1) }, { name: 'Aunty', voice: fem(220, 1.12) }],
  chaat: [{ name: 'Golgappewala', voice: m(116, 1.2, 0.3) }],
};

/** Known male Indian voices (Edge, Windows, macOS); Chrome's Google हिन्दी is female. */
const isMale = (v: SpeechSynthesisVoice) => /\bmale\b|madhur|hemant|prabhat|ravi|rishi/i.test(v.name) && !/female/i.test(v.name);

export class Barks {
  /** clean: polite only; dilli: adds rude street lines; gaali: adds strong abuse (18+). */
  level: 'clean' | 'dilli' | 'gaali' = 'dilli';
  subtitles = true;
  volume = 0.8;
  /**
   * Pre-recorded Indian Hindi voices (Piper: Pratham, male; Priyamvada, female),
   * played from where the speaker stands (set by the game once audio has started).
   * Resolves to the clip length, or 0 if it couldn't play.
   */
  clipPlayer: ((url: string, rate: number, x?: number, z?: number) => Promise<number>) | null = null;
  /** 0..1 loudness at (x, z) for browser speech, which can't be positioned. */
  loudness: (x: number, z: number) => number = () => 1;
  /** Dip the car's own noise while a line plays. */
  duck: (seconds: number) => void = () => {};
  /** Browser speech failed (no audio engine behind the voices): subtitles only from now on. */
  private speechBroken = false;
  /** Google's free web text-to-speech (Hindi). Turned off after repeated load failures (offline, blocked). */
  online = true;
  private onlineFails = 0;
  private clip: HTMLAudioElement | null = null;
  /** Held so the browser doesn't garbage-collect the utterance mid-line (Chrome drops it otherwise). */
  utterance: SpeechSynthesisUtterance | null = null;
  private el: HTMLDivElement;
  private cooldown = 0;
  /** Lines said lately, so the same one doesn't come round again soon. */
  private recent: string[] = [];
  private hideTimer = 0;
  private voices: SpeechSynthesisVoice[] = [];

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'subtitle';
    document.body.append(this.el);
    const pick = () => {
      const vs = speechSynthesis?.getVoices?.() ?? [];
      // Indian voices only (hi-IN, en-IN): Hinglish read by an American voice sounds wrong. eSpeak
      // (Linux speech-dispatcher) lists a "Hindi" too, but it is a robot reading letters.
      this.voices = vs.filter((v) => /^(hi|en)[-_]IN$/i.test(v.lang) && !/espeak/i.test(v.name));
    };
    if ('speechSynthesis' in window) {
      pick();
      speechSynthesis.addEventListener?.('voiceschanged', pick);
    }
  }

  /** Whether lines are read by the browser's speech engine (an Indian voice is installed). */
  get usesBrowserSpeech() {
    return this.voices.length > 0 && !this.speechBroken;
  }

  private browserVoice(gender: 'm' | 'f') {
    const hi = this.voices.filter((v) => /^hi/i.test(v.lang));
    const pool = hi.length ? hi : this.voices;
    return pool.find((v) => isMale(v) === (gender === 'm')) ?? pool[0];
  }

  /** Shouts a line for an event, unless someone shouted very recently. */
  say(ev: BarkEvent, speaker: string, urgent = false, x?: number, z?: number) {
    if (this.cooldown > 0 && !urgent) return;
    // Lines said lately are skipped (unless that empties the pool), so the street doesn't repeat itself.
    const pick = (l: string[]) => {
      const fresh = l.filter((x) => !this.recent.includes(x));
      const pool = fresh.length ? fresh : l;
      return pool[Math.floor(Math.random() * pool.length)];
    };
    const rude = this.level !== 'clean' ? DILLI[ev] ?? [] : [];
    const strong = this.level === 'gaali' ? GAALI[ev] ?? [] : [];
    const r = Math.random();
    // Gaali mode: mostly strong abuse; Dilli mode: mostly rude; always some clean lines.
    const tier = strong.length && r < 0.6 ? 'gaali' : rude.length && r < (strong.length ? 0.82 : 0.6) ? 'dilli' : 'clean';
    const base = pick(tier === 'gaali' ? strong : tier === 'dilli' ? rude : CLEAN[ev]);
    this.recent.push(base);
    if (this.recent.length > 14) this.recent.shift();
    // Sometimes an interjection in front or a tag after, from the same register (or milder).
    let line = base, hindi = HINDI[base] ?? base;
    const reg = (this.level === 'gaali' && Math.random() < 0.5 ? 'gaali' : this.level !== 'clean' && Math.random() < 0.6 ? 'dilli' : 'clean') as 'clean' | 'dilli' | 'gaali';
    const roll = CALM.has(ev) ? 0.5 : Math.random();
    const startsWithCall = /^(Arre|Oye|Abe|Haaye|Hey|Uff|Teri|Behen|Hat ja)/i.test(base);
    if (roll < 0.28 && !startsWithCall) {
      const [o, oh] = OPEN[reg][Math.floor(Math.random() * OPEN[reg].length)];
      line = `${o}, ${base.charAt(0).toLowerCase()}${base.slice(1)}`;
      hindi = `${oh}, ${hindi}`;
    } else if (roll > 0.78) {
      const [t, th] = TAG[reg][Math.floor(Math.random() * TAG[reg].length)];
      line = `${base} ${t}`;
      hindi = `${hindi} ${th}`;
    }
    // Recorded lines keep their recorded voice: no opener or tag that the clip doesn't have.
    if (VOICE_CLIPS[base] && this.clipPlayer) {
      line = base;
      hindi = HINDI[base] ?? base;
    }
    const cast = CHARACTERS[speaker] ?? CHARACTERS.ped;
    const who = cast[Math.floor(Math.random() * cast.length)];
    // A woman speaking (and, in a women's fight, to another woman): Hindi verbs say so. Those
    // forms are recorded too, in the female voices (scripts/voices/lines.py makes the same change).
    if (who.voice.gender === 'f') [line, hindi] = feminine(line, hindi, speaker === 'brawlerF');
    HINDI[line] = hindi;
    this.cooldown = 2.6;
    if (this.subtitles) {
      this.el.innerHTML = `<b>${who.name}:</b> ${line}`;
      this.el.classList.add('show');
      this.hideTimer = 2.8;
    }
    if (this.volume <= 0) return;
    const id = VOICE_CLIPS[line];
    if (id && this.clipPlayer) {
      void this.speakClip(id, line, who, x, z);
      return;
    }
    if (this.online && this.speakOnline(line, who, x, z)) return;
    this.speakLocal(line, who, x, z);
  }

  /** The recorded clip in the speaker's voice; falls back to online/Indian browser speech if it won't load. */
  private async speakClip(id: string, line: string, who: Character, x?: number, z?: number) {
    const v = who.voice;
    // One recording per gender; the character's own pitch and pace come from the playback rate,
    // kept within about ±2.5 semitones so the words stay natural.
    const rate = Math.max(0.87, Math.min(1.18, (v.f0 / (v.gender === 'm' ? 112 : 215)) ** 0.5 * (0.97 + v.rate * 0.03)));
    const len = await this.clipPlayer!(`${import.meta.env.BASE_URL}voices/${v.gender}/${id}.mp3`, rate, x, z);
    if (len > 0) {
      this.duck(len + 0.2);
      this.hideTimer = Math.max(this.hideTimer, len + 0.6);
      return;
    }
    if (this.online && this.speakOnline(line, who, x, z)) return;
    this.speakLocal(line, who, x, z);
  }

  /**
   * Plays the line from Google's web TTS (the voice behind Translate's speaker
   * button) in an audio element. Its responses can't be read cross-origin, so
   * it can't be panned; the character comes from playback rate with pitch
   * correction off (deeper and slower for men, higher for kids) and loudness
   * from distance. Falls back to an Indian browser voice if the clip can't load.
   */
  private speakOnline(line: string, who: Character, x?: number, z?: number) {
    const text = HINDI[line] ?? line;
    const a = new Audio();
    a.preload = 'auto';
    const v = who.voice;
    // The Google Hindi voice is female (~215 Hz). Men drop ~3–4 semitones, women and kids rise with f0.
    // Kept within about ±3 semitones: bigger shifts smear the consonants and the line stops being clear.
    const rate = v.gender === 'm' ? 0.88 * (v.f0 / 110) ** 0.3 : (v.f0 / 215) ** 0.4;
    const el = a as HTMLAudioElement & { mozPreservesPitch?: boolean };
    el.preservesPitch = false;
    el.mozPreservesPitch = false;
    const pitch = Math.max(0.84, Math.min(1.2, rate * (0.96 + v.rate * 0.04)));
    // Shouts carry: anyone close enough to be heard is heard clearly (an <audio> element can't go above 1).
    a.volume = Math.min(1, this.volume * (x === undefined || z === undefined ? 1 : Math.max(0.7, Math.min(1, this.loudness(x, z) * 1.6))));
    let failed = false;
    const fail = () => {
      if (failed) return;
      failed = true;
      if (++this.onlineFails >= 3) this.online = false;
      this.speakLocal(line, who, x, z);
    };
    a.onerror = fail;
    a.onplaying = () => {
      this.onlineFails = 0;
      const len = (isFinite(a.duration) ? a.duration : 1.5) / a.playbackRate;
      this.duck(len + 0.2);
      this.hideTimer = Math.max(this.hideTimer, len + 0.6);
    };
    a.src = `https://translate.google.com/translate_tts?ie=UTF-8&tl=hi&client=tw-ob&q=${encodeURIComponent(text)}`;
    // Loading a source resets playbackRate to the default, so set both after src.
    a.defaultPlaybackRate = a.playbackRate = pitch;
    this.clip?.pause();
    this.clip = a;
    a.play().catch((e: DOMException) => {
      // Autoplay refusal (no gesture yet) isn't a network failure: just skip this line.
      if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') fail();
    });
    return true;
  }

  /** An installed Indian browser voice (hi-IN or en-IN) reads the line; with none, it stays a subtitle. */
  private speakLocal(line: string, who: Character, x?: number, z?: number) {
    if (!this.usesBrowserSpeech) return;
    if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
    speechSynthesis.resume();
    const v = this.browserVoice(who.voice.gender);
    // A Hindi voice gets the Devanagari (read as Hindi); an Indian English one the Roman Hinglish.
    const u = new SpeechSynthesisUtterance(/^hi/i.test(v.lang) ? HINDI[line] ?? line : line);
    this.utterance = u;
    u.voice = v;
    u.lang = v.lang;
    u.rate = Math.min(1.6, 1.05 * who.voice.rate);
    // Browser voices have one timbre: pitch carries the character (low uncle, high kid).
    const base = who.voice.gender === 'm' ? (isMale(v) ? 1 : 0.62) : 1.05;
    u.pitch = Math.max(0.1, Math.min(2, base * (who.voice.f0 / (who.voice.gender === 'm' ? 110 : 215)) ** 0.8));
    u.volume = Math.min(1, this.volume * (x === undefined || z === undefined ? 1 : Math.max(0.7, Math.min(1, this.loudness(x, z) * 1.6))));
    // Some systems list voices but have no engine behind them (Linux without
    // speech-dispatcher): no 'start' within a second means subtitles only from then on.
    let started = false;
    const broken = () => {
      if (started || this.speechBroken) return;
      this.speechBroken = true;
      speechSynthesis.cancel();
    };
    u.onstart = () => {
      started = true;
      this.duck(line.length * 0.07 + 0.5);
    };
    u.onerror = (e) => {
      if (e.error !== 'interrupted' && e.error !== 'canceled') broken();
    };
    setTimeout(broken, 1200);
    speechSynthesis.speak(u);
  }

  update(dt: number) {
    this.cooldown -= dt;
    if (this.hideTimer > 0 && (this.hideTimer -= dt) <= 0) this.el.classList.remove('show');
  }
}
