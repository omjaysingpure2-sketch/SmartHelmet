import type { AppLanguage, StoredDetectionRecord } from '../types/detection';

export const DAILY_SAFETY_TIPS: Record<AppLanguage, string[]> = {
  en: [
    'Always wear a properly fitted, certified helmet (BIS/ISI, DOT, or ECE) while riding.',
    'Fasten the helmet chin strap securely before moving — an unstrapped helmet offers little protection.',
    'Never carry more than two riders (rider and one pillion) on a two-wheeler.',
    'Follow all traffic signals and slow down before intersections even when you have a green light.',
    'Avoid using a mobile phone or headphones while riding — pull over safely to take a call.',
    'Maintain a safe braking distance from vehicles ahead, especially on wet or gravel roads.',
    'Switch on low-beam headlights at dusk, night, or during heavy rain to stay clearly visible.',
    'Check tire pressure, brakes, mirrors, and brake lights before long rides.',
  ],
  hi: [
    'वाहन चलाते समय हमेशा सही तरीके से और प्रमाणित (BIS/ISI) हेलमेट पहनें।',
    'गाड़ी चलाने से पहले हेलमेट का चिन स्ट्रैप कसकर बांधें — खुला हेलमेट पर्याप्त सुरक्षा नहीं देता।',
    'दोपहिया वाहन पर दो से अधिक लोगों (चालक और एक पीछे बैठा यात्री) को कभी न बिठाएं।',
    'सभी ट्रैफिक सिग्नल का पालन करें और चौराहे के पास गति धीमी रखें।',
    'वाहन चलाते समय मोबाइल फ़ोन या हेडफ़ोन का उपयोग न करें — कॉल लेने के लिए सुरक्षित किनारे रुकें।',
    'आगे के वाहन से सुरक्षित दूरी बनाए रखें, विशेषकर गीली या फिसलन भरी सड़क पर।',
    'शाम, रात या तेज बारिश में दृश्यता के लिए लो-बीम हेडलाइट चालू रखें।',
    'लंबी यात्रा से पहले टायर प्रेशर, ब्रेक, मिरर और इंडिकेटर जरूर जांच लें।',
  ],
  mr: [
    'वाहन चालवताना नेहमी योग्य प्रकारे आणि प्रमाणित (BIS/ISI) हेल्मेट घाला.',
    'वाहन सुरू करण्यापूर्वी हेल्मेटचा चिन स्ट्रॅप नीट बांधा — सैल हेल्मेट सुरक्षित नसते.',
    'दुचाकीवरून कधीही दोनपेक्षा जास्त व्यक्तींनी (चालक व एक सहप्रवासी) प्रवास करू नका.',
    'सर्व वाहतूक सिग्नलचे पालन करा आणि चौकाजवळ वेग कमी ठेवा.',
    'वाहन चालवताना मोबाईल फोन किंवा हेडफोन वापरू नका — कॉलसाठी सुरक्षित बाजूला थांबा.',
    'पुढील वाहनापासून सुरक्षित अंतर ठेवा, विशेषतः पावसाळी किंवा निसरड्या रस्त्यावर.',
    'संध्याकाळी, रात्री किंवा जोरदार पावसात स्पष्ट दिसण्यासाठी लो-बीम हेडलाइट सुरू ठेवा.',
    'प्रवासापूर्वी टायरची हवा, ब्रेक, आरसे आणि इंडिकेटर्स तपासा.',
  ],
};

export function getDailySafetyTip(language: AppLanguage): string {
  const tips = DAILY_SAFETY_TIPS[language] || DAILY_SAFETY_TIPS.en;
  const now = new Date();
  const daySeed = now.getFullYear() * 366 + now.getMonth() * 31 + now.getDate();
  return tips[daySeed % tips.length];
}

export interface RealDetectionStats {
  totalRecords: number;
  totalRiders: number;
  helmetCount: number;
  noHelmetCount: number;
  tripleRidingCount: number;
  uncertainCount: number;
  compliancePct: number | null;
  recent7DaysRecords: number;
  recent7DaysViolations: number;
  recent7DaysSafe: number;
}

export function computeRealDetectionStats(detections: StoredDetectionRecord[]): RealDetectionStats {
  const now = Date.now();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

  let totalRiders = 0;
  let helmetCount = 0;
  let noHelmetCount = 0;
  let tripleRidingCount = 0;
  let uncertainCount = 0;
  let recent7DaysRecords = 0;
  let recent7DaysViolations = 0;
  let recent7DaysSafe = 0;

  for (const d of detections) {
    totalRiders += d.riderCount || 0;
    helmetCount += d.helmetCount || 0;
    noHelmetCount += d.noHelmetCount || 0;
    uncertainCount += d.uncertainCount || 0;
    if (d.tripleRiding) tripleRidingCount += 1;

    const ts = new Date(d.timestampIso).getTime();
    if (!Number.isNaN(ts) && now - ts <= sevenDaysMs) {
      recent7DaysRecords += 1;
      if (d.overallStatus === 'warning' || d.tripleRiding || d.noHelmetCount > 0) {
        recent7DaysViolations += 1;
      } else if (d.overallStatus === 'safe') {
        recent7DaysSafe += 1;
      }
    }
  }

  const definite = helmetCount + noHelmetCount;
  const compliancePct = definite > 0 ? Math.round((helmetCount / definite) * 1000) / 10 : null;

  return {
    totalRecords: detections.length,
    totalRiders,
    helmetCount,
    noHelmetCount,
    tripleRidingCount,
    uncertainCount,
    compliancePct,
    recent7DaysRecords,
    recent7DaysViolations,
    recent7DaysSafe,
  };
}

export interface SafetyRecommendationItem {
  id: string;
  severity: 'safe' | 'warning' | 'info';
  title: string;
  body: string;
}

export function buildPersonalizedRecommendations(
  detections: StoredDetectionRecord[],
  language: AppLanguage
): {
  hasEnoughData: boolean;
  stats: RealDetectionStats;
  weeklySummary: string;
  items: SafetyRecommendationItem[];
} {
  const stats = computeRealDetectionStats(detections);

  if (detections.length === 0) {
    const emptyMsg =
      language === 'hi'
        ? 'अभी तक पर्याप्त डिटेक्शन डेटा उपलब्ध नहीं है। व्यक्तिगत सुरक्षा सुझाव देखने के लिए लाइव डिटेक्शन या इमेज/वीडियो जांच करें।'
        : language === 'mr'
          ? 'सध्या पुरेसा तपासणी डेटा उपलब्ध नाही. वैयक्तिक सुरक्षा सूचना पाहण्यासाठी लाईव्ह डिटेक्शन किंवा फोटो/व्हिडिओ तपासणी करा.'
          : 'Not enough detection data yet. Run live camera scans or upload images/videos to generate personalized safety recommendations from real records.';

    return {
      hasEnoughData: false,
      stats,
      weeklySummary: emptyMsg,
      items: [],
    };
  }

  const items: SafetyRecommendationItem[] = [];

  if (stats.noHelmetCount >= 3) {
    items.push({
      id: 'repeat-no-helmet',
      severity: 'warning',
      title:
        language === 'hi'
          ? 'बार-बार बिना हेलमेट उल्लंघन चेतावनी'
          : language === 'mr'
            ? 'वारंवार हेल्मेटशिवाय प्रवासाचा इशारा'
            : 'Repeated No-Helmet Violation Warning',
      body:
        language === 'hi'
          ? `आपके सहेजे गए रिकॉर्ड में ${stats.noHelmetCount} बिना हेलमेट मामले दर्ज हैं। सवारी शुरू करने से पहले प्रमाणित हेलमेट और बंधी स्ट्रैप को अनिवार्य बनाएं।`
          : language === 'mr'
            ? `तुमच्या जतन केलेल्या नोंदींमध्ये ${stats.noHelmetCount} हेल्मेटशिवाय घटना आढळल्या आहेत. प्रवास सुरू करण्यापूर्वी प्रमाणित हेल्मेट व बांधलेला स्ट्रॅप अनिवार्य करा.`
            : `${stats.noHelmetCount} no-helmet violation(s) were recorded in your saved history. Reinforce mandatory certified helmet use and fastened chin straps before every ride.`,
    });
  } else if (stats.noHelmetCount > 0) {
    items.push({
      id: 'no-helmet',
      severity: 'warning',
      title:
        language === 'hi'
          ? 'हेलमेट अनुपालन सुधारें'
          : language === 'mr'
            ? 'हेल्मेट वापर सुधारणा'
            : 'Improve Helmet Compliance',
      body:
        language === 'hi'
          ? `सहेजे गए रिकॉर्ड में ${stats.noHelmetCount} बिना हेलमेट घटना मिली है। नियमित जांच और स्पष्ट अनुस्मारक से इसे शून्य किया जा सकता है।`
          : language === 'mr'
            ? `जतन केलेल्या नोंदींत ${stats.noHelmetCount} हेल्मेटशिवाय नोंद आहे. नियमित तपासणीने सुरक्षितता वाढवता येईल.`
            : `${stats.noHelmetCount} no-helmet incident(s) appeared in your saved records. Keep a spare properly fitted helmet ready for pillion riders too.`,
    });
  }

  if (stats.tripleRidingCount > 0) {
    items.push({
      id: 'triple-riding',
      severity: 'warning',
      title:
        language === 'hi'
          ? 'ट्रिपल राइडिंग जोखिम चेतावनी'
          : language === 'mr'
            ? 'ट्रिपल रायडिंग धोका इशारा'
            : 'Triple-Riding Risk Alert',
      body:
        language === 'hi'
          ? `इतिहास में ${stats.tripleRidingCount} ट्रिपल राइडिंग घटना दर्ज है। दोपहिया वाहन पर दो से अधिक यात्री संतुलन और ब्रेकिंग सुरक्षा को गंभीर रूप से कम करते हैं।`
          : language === 'mr'
            ? `इतिहासात ${stats.tripleRidingCount} ट्रिपल रायडिंग घटना नोंदवली आहे. दोनपेक्षा जास्त प्रवासी संतुलन व ब्रेक क्षमतेस धोका निर्माण करतात.`
            : `${stats.tripleRidingCount} triple-riding event(s) were detected in your history. Extra passengers severely reduce balance, braking efficiency, and steering control.`,
    });
  }

  if (stats.compliancePct !== null && stats.compliancePct >= 85 && stats.tripleRidingCount === 0) {
    items.push({
      id: 'high-compliance',
      severity: 'safe',
      title:
        language === 'hi'
          ? 'उत्कृष्ट हेलमेट अनुपालन'
          : language === 'mr'
            ? 'उत्तम हेल्मेट अनुपालन'
            : 'Strong Helmet Compliance',
      body:
        language === 'hi'
          ? `निश्चित सवार जांचों में हेलमेट अनुपालन दर ${stats.compliancePct}% है। इसी सुरक्षित आदत को बनाए रखें और रात/बारिश में अधिक सतर्क रहें।`
          : language === 'mr'
            ? `निश्चित स्वार तपासणीत हेल्मेट अनुपालन दर ${stats.compliancePct}% आहे. ही सुरक्षित सवय कायम ठेवा आणि रात्री/पावसात अधिक काळजी घ्या.`
            : `Definite rider checks show ${stats.compliancePct}% helmet compliance across saved records. Maintain this habit and verify chin-strap fit regularly.`,
    });
  }

  if (stats.uncertainCount > 0) {
    items.push({
      id: 'scan-quality',
      severity: 'info',
      title:
        language === 'hi'
          ? 'कैमरा और रोशनी गुणवत्ता सुझाव'
          : language === 'mr'
            ? 'कॅमेरा व प्रकाश गुणवत्ता सूचना'
            : 'Camera Clarity Suggestion',
      body:
        language === 'hi'
          ? `${stats.uncertainCount} अनिश्चित जांच को उल्लंघन नहीं गिना गया। बेहतर परिणाम के लिए पर्याप्त रोशनी और स्थिर कैमरा कोण रखें।`
          : language === 'mr'
            ? `${stats.uncertainCount} अस्पष्ट तपासण्या नियमभंग मानल्या गेल्या नाहीत. अधिक अचूकतेसाठी चांगला प्रकाश व स्थिर कॅमेरा ठेवा.`
            : `${stats.uncertainCount} uncertain check(s) were safely excluded from violations. Improve lighting or camera stability for clearer verification.`,
    });
  }

  const weeklySummary =
    stats.recent7DaysRecords === 0
      ? language === 'hi'
        ? 'पिछले 7 दिनों में कोई नई जांच दर्ज नहीं है। ऊपर दिए गए सुझाव आपके पुराने रिकॉर्ड पर आधारित हैं।'
        : language === 'mr'
          ? 'गेल्या 7 दिवसांत कोणतीही नवीन तपासणी नोंदवलेली नाही. वरील सूचना पूर्वीच्या नोंदींवर आधारित आहेत.'
          : 'No detections were recorded in the last 7 days. Recommendations above reflect your earlier saved history.'
      : language === 'hi'
        ? `पिछले 7 दिनों में ${stats.recent7DaysRecords} रिकॉर्ड दर्ज हुए: ${stats.recent7DaysSafe} सुरक्षित और ${stats.recent7DaysViolations} उल्लंघन।`
        : language === 'mr'
          ? `गेल्या 7 दिवसांत ${stats.recent7DaysRecords} नोंदी झाल्या: ${stats.recent7DaysSafe} सुरक्षित आणि ${stats.recent7DaysViolations} नियमभंग.`
          : `Last 7 days: ${stats.recent7DaysRecords} saved event(s) — ${stats.recent7DaysSafe} safe check(s) and ${stats.recent7DaysViolations} violation event(s).`;

  return { hasEnoughData: true, stats, weeklySummary, items };
}

export const SAFETY_QUICK_PROMPTS: Record<AppLanguage, string[]> = {
  en: [
    'How should I choose a certified helmet?',
    'What are the biggest risks of triple riding?',
    'Give me rainy weather riding precautions.',
    'How should I ride safely at night?',
  ],
  hi: [
    'प्रमाणित हेलमेट कैसे चुनें?',
    'ट्रिपल राइडिंग के मुख्य जोखिम क्या हैं?',
    'बारिश में दोपहिया वाहन चलाते समय क्या सावधानी रखें?',
    'रात में सुरक्षित ड्राइविंग कैसे करें?',
  ],
  mr: [
    'प्रमाणित हेल्मेट कसे निवडावे?',
    'ट्रिपल रायडिंगचे प्रमुख धोके कोणते?',
    'पावसात दुचाकी चालवताना कोणती काळजी घ्यावी?',
    'रात्री सुरक्षित वाहन कसे चालवावे?',
  ],
};

export interface LearningSectionContent {
  helmetGuideTitle: string;
  helmetGuidePoints: string[];
  wearingTitle: string;
  wearingSteps: string[];
  maintenanceTitle: string;
  maintenancePoints: string[];
  mistakesTitle: string;
  mistakesPoints: string[];
  signsTitle: string;
  signs: Array<{ code: 'stop' | 'speed' | 'no_entry' | 'helmet' | 'pedestrian' | 'slippery'; label: string; desc: string }>;
  emergencyTitle: string;
  emergencySubtitle: string;
  emergencySteps: string[];
  emergencyDisclaimer: string;
}

export const SAFETY_LEARNING: Record<AppLanguage, LearningSectionContent> = {
  en: {
    helmetGuideTitle: 'Helmet Safety Guide',
    helmetGuidePoints: [
      'Always choose a certified helmet (BIS/ISI in India, DOT, or ECE standard).',
      'Full-face helmets offer the strongest chin, jaw, and face protection.',
      'Replace any helmet immediately after a crash or hard impact, even if cracks are invisible.',
      'Prefer bright or reflective accents for better visibility at night and in rain.',
    ],
    wearingTitle: 'Correct Helmet Wearing Method',
    wearingSteps: [
      'Measure your head circumference to pick a snug fit — it should not wobble when you shake your head.',
      'Position the helmet level, about two fingers above your eyebrows.',
      'Fasten the chin strap tightly so only one or two fingers fit under the strap.',
      'Check that the visor is clean, scratch-free, and does not block side vision.',
    ],
    maintenanceTitle: 'Helmet Maintenance',
    maintenancePoints: [
      'Clean the visor gently with mild soap water and a soft microfiber cloth.',
      'Air-dry inner padding in shade to prevent odor and liner wear.',
      'Store the helmet away from direct sunlight, heat, and fuel fumes.',
      'Inspect strap buckles, visor hinges, and outer shell regularly for wear.',
    ],
    mistakesTitle: 'Common Riding Mistakes',
    mistakesPoints: [
      'Carrying the helmet on the handlebar or wearing it without buckling the strap.',
      'Riding with three people on a motorcycle or scooter.',
      'Weaving between lanes, overtaking on blind turns, or jumping signals.',
      'Using mobile phones, earbuds, or riding fast on wet painted road markings.',
    ],
    signsTitle: 'Essential Traffic Signs',
    signs: [
      { code: 'stop', label: 'Stop', desc: 'Come to a complete halt and yield before proceeding.' },
      { code: 'speed', label: 'Speed Limit (40)', desc: 'Do not exceed the posted safe speed in that zone.' },
      { code: 'no_entry', label: 'No Entry', desc: 'Entry prohibited from this direction for vehicles.' },
      { code: 'helmet', label: 'Helmet Mandatory', desc: 'Two-wheeler riders and pillion passengers must wear helmets.' },
      { code: 'pedestrian', label: 'Pedestrian Crossing', desc: 'Slow down and let pedestrians cross safely.' },
      { code: 'slippery', label: 'Slippery Road', desc: 'Reduce speed and avoid sudden braking or sharp turns.' },
    ],
    emergencyTitle: 'Emergency Assistance (India: 112)',
    emergencySubtitle: 'In a serious road accident, contact official emergency services immediately.',
    emergencySteps: [
      'Move yourself to a safe spot away from oncoming traffic and switch on hazard lights if available.',
      'Call India’s unified emergency number 112 for ambulance, police, and rescue support.',
      'Do NOT move a seriously injured person unless there is immediate danger such as fire or traffic.',
      'Keep the injured person calm, avoid giving water or food if unconscious, and stay until help arrives.',
    ],
    emergencyDisclaimer:
      'HelmGuard AI does not automatically place calls or share your location. This information is educational and does not replace police, doctors, or emergency responders.',
  },
  hi: {
    helmetGuideTitle: 'हेलमेट सुरक्षा मार्गदर्शिका',
    helmetGuidePoints: [
      'हमेशा प्रमाणित हेलमेट (भारत में BIS/ISI, DOT या ECE) ही खरीदें।',
      'फुल-फेस हेलमेट चेहरे, जबड़े और सिर को सबसे बेहतर सुरक्षा देता है।',
      'दुर्घटना या तेज झटके के बाद बाहरी दरार न दिखे तब भी हेलमेट बदल दें।',
      'रात और बारिश में साफ दिखने के लिए चमकीले या रिफ्लेक्टिव हेलमेट चुनें।',
    ],
    wearingTitle: 'हेलमेट पहनने का सही तरीका',
    wearingSteps: [
      'सिर के सही माप का हेलमेट चुनें ताकि हिलने पर ढीला न पड़े।',
      'हेलमेट को भौंहों से लगभग दो उंगली ऊपर सीधा रखें।',
      'चिन स्ट्रैप कसकर बांधें — स्ट्रैप और ठोड़ी के बीच बस 1–2 उंगलियों की जगह हो।',
      'जांचें कि वाइज़र साफ हो और दाएं-बाएं की दृश्यता बाधित न हो।',
    ],
    maintenanceTitle: 'हेलमेट की देखभाल',
    maintenancePoints: [
      'वाइज़र को हल्के साबुन के पानी और नरम कपड़े से साफ करें।',
      'अंदर की पैडिंग को छांव में सुखाएं ताकि नमी और गंध न रहे।',
      'हेलमेट को सीधी धूप, तेज गर्मी और पेट्रोल की गंध से दूर रखें।',
      'बकल, स्ट्रैप, वाइज़र लॉक और बाहरी खोल की नियमित जांच करें।',
    ],
    mistakesTitle: 'आम ड्राइविंग गलतियां',
    mistakesPoints: [
      'हेलमेट हैंडल पर लटकाना या बिना स्ट्रैप बांधे पहनना।',
      'दोपहिया वाहन पर तीन लोगों को बैठाना (ट्रिपल राइडिंग)।',
      'अंधे मोड़ पर ओवरटेक करना या सिग्नल तोड़ना।',
      'ड्राइविंग के दौरान मोबाइल या ईयरफ़ोन का उपयोग करना।',
    ],
    signsTitle: 'महत्वपूर्ण ट्रैफिक संकेत',
    signs: [
      { code: 'stop', label: 'रुकें (Stop)', desc: 'पूरी तरह रुकें और रास्ता सुरक्षित होने पर ही आगे बढ़ें।' },
      { code: 'speed', label: 'गति सीमा (40)', desc: 'तय की गई सुरक्षित गति सीमा से तेज न चलाएं।' },
      { code: 'no_entry', label: 'प्रवेश निषेध', desc: 'इस दिशा से वाहनों का प्रवेश मना है।' },
      { code: 'helmet', label: 'हेलमेट अनिवार्य', desc: 'चालक और पीछे बैठे यात्री दोनों के लिए हेलमेट आवश्यक।' },
      { code: 'pedestrian', label: 'पैदल पारपथ', desc: 'गति धीमी करें और पैदल यात्रियों को पहले जाने दें।' },
      { code: 'slippery', label: 'फिसलन भरी सड़क', desc: 'गति कम रखें और अचानक ब्रेक या तेज मोड़ से बचें।' },
    ],
    emergencyTitle: 'आपातकालीन सहायता (भारत: 112)',
    emergencySubtitle: 'गंभीर सड़क दुर्घटना की स्थिति में तुरंत आधिकारिक आपातकालीन सेवाओं से संपर्क करें।',
    emergencySteps: [
      'खुद को चलते ट्रैफिक से सुरक्षित दूरी पर ले जाएं और संभव हो तो चेतावनी संकेत चालू करें।',
      'एम्बुलेंस, पुलिस और बचाव सहायता के लिए भारत के आपातकालीन नंबर 112 पर कॉल करें।',
      'आग या ट्रैफिक जैसे तत्काल खतरे के बिना गंभीर रूप से घायल व्यक्ति को न हिलाएं।',
      'घायल को शांत रखें, बेहोश होने पर पानी/भोजन न दें और मदद आने तक पास रहें।',
    ],
    emergencyDisclaimer:
      'HelmGuard AI अपने आप कॉल नहीं करता और न ही आपकी लोकेशन बिना अनुमति भेजता है। यह जानकारी पुलिस, डॉक्टर या आपातकालीन सेवा का विकल्प नहीं है।',
  },
  mr: {
    helmetGuideTitle: 'हेल्मेट सुरक्षा मार्गदर्शिका',
    helmetGuidePoints: [
      'नेहमी प्रमाणित हेल्मेट (भारतात BIS/ISI, DOT किंवा ECE) वापरा.',
      'फुल-फेस हेल्मेट डोके, चेहरा आणि जबड्याचे सर्वोत्तम रक्षण करते.',
      'अपघात किंवा मोठ्या धक्क्यांनंतर भेग न दिसल्यासही हेल्मेट तात्काळ बदला.',
      'रात्री व पावसात दिसण्यासाठी चमकदार किंवा रिफ्लेक्टिव्ह रंग निवडा.',
    ],
    wearingTitle: 'हेल्मेट घालण्याची योग्य पद्धत',
    wearingSteps: [
      'डोक्याच्या मापानुसार घट्ट बसणारे हेल्मेट निवडा — ते हलू नये.',
      'हेल्मेट भुवयांपासून साधारण दोन बोटे वर सरळ ठेवा.',
      'चिन स्ट्रॅप व्यवस्थित बांधा — स्ट्रॅपखाली फक्त १–२ बोटे जातील इतकाच घट्ट असावा.',
      'व्हायझर स्वच्छ असल्याचे आणि बाजूचा रस्ता स्पष्ट दिसत असल्याचे तपासा.',
    ],
    maintenanceTitle: 'हेल्मेटची काळजी',
    maintenancePoints: [
      'व्हायझर सौम्य साबणाचे पाणी व मऊ कापडाने स्वच्छ करा.',
      'आतील कुशन सावलीत वाळवा जेणेकरून दुर्गंधी राहणार नाही.',
      'हेल्मेट तीव्र उन्हापासून, उष्णतेपासून व इंधनाच्या वासापासून दूर ठेवा.',
      'स्ट्रॅप बकल, व्हायझर बिजागर व बाह्य कवच नियमित तपासा.',
    ],
    mistakesTitle: 'सामान्य ड्रायव्हिंग चुका',
    mistakesPoints: [
      'हेल्मेट हँडलवर अडकवणे किंवा स्ट्रॅप न बांधता वापरणे.',
      'दुचाकीवरून तीन जणांनी प्रवास करणे (ट्रिपल रायडिंग).',
      'वळणावर ओव्हरटेक करणे किंवा सिग्नल मोडणे.',
      'वाहन चालवताना मोबाईल फोन किंवा इअरफोन वापरणे.',
    ],
    signsTitle: 'महत्त्वाची वाहतूक चिन्हे',
    signs: [
      { code: 'stop', label: 'थांबा (Stop)', desc: 'पूर्ण थांबा आणि रस्ता सुरक्षित झाल्यावरच पुढे जा.' },
      { code: 'speed', label: 'वेग मर्यादा (40)', desc: 'दिलेल्या सुरक्षित वेगमर्यादेपेक्षा जास्त वेगाने जाऊ नका.' },
      { code: 'no_entry', label: 'प्रवेश बंद', desc: 'या बाजूने वाहनांना प्रवेश नाही.' },
      { code: 'helmet', label: 'हेल्मेट सक्तीचे', desc: 'चालक व सहप्रवासी दोघांसाठी हेल्मेट अनिवार्य आहे.' },
      { code: 'pedestrian', label: 'पादचारी क्रॉसिंग', desc: 'वेग कमी करा व पादचाऱ्यांना सुरक्षित रस्ता ओलांडू द्या.' },
      { code: 'slippery', label: 'निसरडा रस्ता', desc: 'वेग कमी ठेवा आणि अचानक ब्रेक किंवा तीक्ष्ण वळण टाळा.' },
    ],
    emergencyTitle: 'आपत्कालीन मदत (भारत: 112)',
    emergencySubtitle: 'गंभीर रस्ता अपघातामध्ये तात्काळ अधिकृत आपत्कालीन सेवेशी संपर्क साधा.',
    emergencySteps: [
      'प्रथम स्वतःला चालू वाहतुकीपासून सुरक्षित ठिकाणी हलवा.',
      'रुग्णवाहिका, पोलीस आणि मदतीसाठी भारताचा आपत्कालीन क्रमांक 112 डायल करा.',
      'आग किंवा वाहतुकीचा तात्काळ धोका असल्याशिवाय गंभीर जखमी व्यक्तीला हलवू नका.',
      'जखमी व्यक्तीला शांत ठेवा, बेशुद्ध असल्यास पाणी/अन्न देऊ नका आणि मदत येईपर्यंत थांबा.',
    ],
    emergencyDisclaimer:
      'HelmGuard AI आपोआप कॉल करत नाही किंवा परवानगीशिवाय लोकेशन पाठवत नाही. ही माहिती पोलीस, डॉक्टर किंवा आपत्कालीन सेवेचा पर्याय नाही.',
  },
};
