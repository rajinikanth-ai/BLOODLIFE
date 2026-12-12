import { useState } from 'react'
import { MessageCircle, Send, X } from 'lucide-react'

type Language = 'en' | 'hi' | 'ta'
type Topic = 'matching' | 'tracking' | 'privacy' | 'components' | 'fallback'

const translations: Record<Language, {
  title: string
  intro: string
  placeholder: string
  send: string
  disclaimer: string
  prompts: Array<[Topic, string]>
  answers: Record<Topic, string>
}> = {
  en: {
    title: 'BloodLife Help',
    intro: 'Ask about donor matching, request tracking, privacy, or blood components.',
    placeholder: 'Type a question…',
    send: 'Send',
    disclaimer: 'This assistant provides platform help only, not medical advice. A treating doctor or blood bank must confirm the required component and compatibility.',
    prompts: [
      ['matching', 'How are donors matched?'],
      ['tracking', 'How do I track a request?'],
      ['privacy', 'When are phone numbers shared?'],
      ['components', 'Which blood component do I choose?'],
    ],
    answers: {
      matching: 'BloodLife screens approved, active, available and consenting donors by component-specific blood-group rules, emergency preference, deferral period, contact/profile completeness and search radius. This is a preliminary screen, not clinical compatibility confirmation.',
      tracking: 'Open Request Tracking on your dashboard. Donor responses and request status update there; use Refresh Tracking for an immediate refresh. Active requests are also refreshed periodically.',
      privacy: 'Phone numbers and email addresses remain hidden until a donor accepts and the coordination stage is authorized. Donor-specific requests do not reveal private contact details.',
      components: 'Select the component(s) specified by the treating team. Whole Blood is collected before component separation. A treating doctor or blood bank must confirm the clinically required component and compatibility.',
      fallback: 'I can help with matching, tracking, privacy and component selection. For a clinical or compatibility decision, contact the treating doctor or blood bank.',
    },
  },
  hi: {
    title: 'BloodLife सहायता',
    intro: 'दाता मिलान, अनुरोध ट्रैकिंग, गोपनीयता या रक्त घटकों के बारे में पूछें।',
    placeholder: 'अपना प्रश्न लिखें…',
    send: 'भेजें',
    disclaimer: 'यह सहायक केवल प्लेटफ़ॉर्म उपयोग में मदद करता है, चिकित्सकीय सलाह नहीं देता। आवश्यक घटक और अनुकूलता की पुष्टि डॉक्टर या ब्लड बैंक से करें।',
    prompts: [
      ['matching', 'दाता कैसे मिलते हैं?'],
      ['tracking', 'अनुरोध कैसे ट्रैक करें?'],
      ['privacy', 'फ़ोन नंबर कब साझा होते हैं?'],
      ['components', 'कौन-सा रक्त घटक चुनें?'],
    ],
    answers: {
      matching: 'BloodLife स्वीकृत, सक्रिय, उपलब्ध और सहमति देने वाले दाताओं की रक्त-घटक नियमों, आपातकालीन पसंद, दान-अंतराल, प्रोफ़ाइल और खोज-दायरे के आधार पर प्रारंभिक जाँच करता है। अंतिम अनुकूलता की पुष्टि चिकित्सकीय टीम करती है।',
      tracking: 'डैशबोर्ड में Request Tracking खोलें। दाता के जवाब और अनुरोध की स्थिति वहाँ दिखती है। तुरंत अपडेट के लिए Refresh Tracking चुनें।',
      privacy: 'दाता के स्वीकार करने और समन्वय चरण अधिकृत होने तक फ़ोन और ईमेल छिपे रहते हैं।',
      components: 'डॉक्टर द्वारा बताए गए घटक चुनें। Whole Blood घटक अलग करने से पहले एकत्र किया गया रक्त है। घटक और अनुकूलता की पुष्टि डॉक्टर या ब्लड बैंक से करें।',
      fallback: 'मैं मिलान, ट्रैकिंग, गोपनीयता और रक्त घटकों पर मदद कर सकता हूँ। चिकित्सकीय निर्णय के लिए डॉक्टर या ब्लड बैंक से संपर्क करें।',
    },
  },
  ta: {
    title: 'BloodLife உதவி',
    intro: 'நன்கொடையாளர் பொருத்தம், கோரிக்கை கண்காணிப்பு, தனியுரிமை அல்லது இரத்தக் கூறுகள் பற்றி கேளுங்கள்.',
    placeholder: 'உங்கள் கேள்வியை எழுதுங்கள்…',
    send: 'அனுப்பு',
    disclaimer: 'இந்த உதவியாளர் தளத்தைப் பயன்படுத்த உதவும்; மருத்துவ ஆலோசனை வழங்காது. தேவையான கூறு மற்றும் பொருத்தத்தை மருத்துவர் அல்லது இரத்த வங்கி உறுதிப்படுத்த வேண்டும்.',
    prompts: [
      ['matching', 'நன்கொடையாளர்கள் எப்படிப் பொருத்தப்படுகிறார்கள்?'],
      ['tracking', 'கோரிக்கையை எப்படிக் கண்காணிப்பது?'],
      ['privacy', 'தொலைபேசி எப்போது பகிரப்படும்?'],
      ['components', 'எந்த இரத்தக் கூறைத் தேர்வு செய்வது?'],
    ],
    answers: {
      matching: 'BloodLife ஒப்புதல் பெற்ற, செயலில் உள்ள, கிடைக்கக்கூடிய நன்கொடையாளர்களை கூறு சார்ந்த இரத்தக் குழு விதிகள், அவசர விருப்பம், தான இடைவெளி, சுயவிவரத் தகவல் மற்றும் தேடல் தூரத்தின் அடிப்படையில் ஆரம்பமாகத் தேர்ந்தெடுக்கிறது. மருத்துவப் பொருத்தத்தை மருத்துவக் குழு உறுதிப்படுத்த வேண்டும்.',
      tracking: 'டாஷ்போர்டில் Request Tracking-ஐத் திறக்கவும். நன்கொடையாளர் பதில்களும் கோரிக்கை நிலையும் அங்கே தெரியும். உடனடி புதுப்பிப்புக்கு Refresh Tracking-ஐத் தேர்ந்தெடுக்கவும்.',
      privacy: 'நன்கொடையாளர் ஏற்றுக்கொண்டு ஒருங்கிணைப்பு நிலை அனுமதிக்கப்படும் வரை தொலைபேசி மற்றும் மின்னஞ்சல் மறைக்கப்படும்.',
      components: 'மருத்துவக் குழு குறிப்பிட்ட கூறுகளைத் தேர்ந்தெடுக்கவும். Whole Blood என்பது கூறுகளாகப் பிரிப்பதற்கு முன் சேகரிக்கப்படும் இரத்தம். கூறு மற்றும் பொருத்தத்தை மருத்துவர் அல்லது இரத்த வங்கி உறுதிப்படுத்த வேண்டும்.',
      fallback: 'பொருத்தம், கண்காணிப்பு, தனியுரிமை மற்றும் கூறுகள் பற்றி உதவ முடியும். மருத்துவ முடிவுகளுக்கு மருத்துவர் அல்லது இரத்த வங்கியை அணுகவும்.',
    },
  },
}

function classifyTopic(question: string): Topic {
  const text = question.toLowerCase()
  if (/privacy|phone|contact|फोन|गोपनीय|தொலைபேசி|தனியுரிமை/.test(text)) return 'privacy'
  if (/component|plasma|platelet|whole blood|prbc|घटक|रक्त घटक|கூறு|இரத்தக் கூறு/.test(text)) return 'components'
  if (/track|status|response|refresh|ट्रैक|स्थिति|अनुरोध|கண்காணி|நிலை|கோரிக்கை/.test(text)) return 'tracking'
  if (/donor|match|radius|दाता|मिलान|நன்கொடையாளர்|பொருத்த/.test(text)) return 'matching'
  return 'fallback'
}

export default function AssistanceChatbot() {
  const [language, setLanguage] = useState<Language>('en')
  const [isOpen, setIsOpen] = useState(false)
  const [question, setQuestion] = useState('')
  const [messages, setMessages] = useState<Array<{ role: 'assistant' | 'user'; text: string }>>([])
  const copy = translations[language]

  const ask = (text: string) => {
    const clean = text.trim()
    if (!clean) return
    const answer = copy.answers[classifyTopic(clean)]
    setMessages((current) => [...current, { role: 'user', text: clean }, { role: 'assistant', text: answer }])
    setQuestion('')
  }

  return (
    <div className="fixed bottom-4 right-4 z-40">
      {isOpen && (
        <section className="mb-3 flex max-h-[70vh] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
          <header className="flex items-center justify-between bg-red-700 px-4 py-3 text-white">
            <div>
              <h2 className="text-sm font-bold">{copy.title}</h2>
              <p className="text-[10px] text-red-100">{copy.intro}</p>
            </div>
            <button type="button" onClick={() => setIsOpen(false)} aria-label="Close help chat">
              <X size={18} />
            </button>
          </header>
          <label className="border-b border-slate-100 px-4 py-2 text-[10px] text-slate-500">
            Language
            <select
              value={language}
              onChange={(event) => setLanguage(event.target.value as Language)}
              className="ml-2 rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700"
            >
              <option value="en">English</option>
              <option value="hi">हिन्दी</option>
              <option value="ta">தமிழ்</option>
            </select>
          </label>
          <div className="min-h-24 flex-1 space-y-2 overflow-y-auto p-3">
            {!messages.length && <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">{copy.intro}</p>}
            {messages.map((message, index) => (
              <p key={`${index}-${message.role}`} className={`rounded-xl p-2.5 text-xs ${message.role === 'user' ? 'ml-6 bg-red-50 text-red-900' : 'mr-4 bg-slate-50 text-slate-700'}`}>
                {message.text}
              </p>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5 border-t border-slate-100 p-3">
            {copy.prompts.map(([topic, label]) => (
              <button key={topic} type="button" onClick={() => ask(label)} className="rounded-full border border-slate-200 px-2 py-1 text-[10px] text-slate-600 hover:bg-slate-50">
                {label}
              </button>
            ))}
          </div>
          <form onSubmit={(event) => { event.preventDefault(); ask(question) }} className="flex gap-2 border-t border-slate-100 p-3">
            <input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder={copy.placeholder} className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-xs" />
            <button type="submit" className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white">
              <Send size={12} />{copy.send}
            </button>
          </form>
          <p className="px-3 pb-3 text-[10px] leading-4 text-slate-500">{copy.disclaimer}</p>
        </section>
      )}
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        aria-expanded={isOpen}
        className="ml-auto flex items-center gap-2 rounded-full bg-red-700 px-4 py-3 text-sm font-bold text-white shadow-lg hover:bg-red-800"
      >
        <MessageCircle size={18} />{language === 'en' ? 'Help' : language === 'hi' ? 'सहायता' : 'உதவி'}
      </button>
    </div>
  )
}
