// Feeds and languages of the countries served by meteoalarm.org
// Keys are ISO 3166-1 alpha-2 codes (https://de.wikipedia.org/wiki/ISO-3166-1-Kodierliste), except 'UK'.

const FEED_NAMES: Record<string, string> = {
    AT: 'austria',
    BE: 'belgium',
    BA: 'bosnia-herzegovina',
    BG: 'bulgaria',
    HR: 'croatia',
    CY: 'cyprus',
    CZ: 'czechia',
    DK: 'denmark',
    EE: 'estonia',
    FI: 'finland',
    FR: 'france',
    DE: 'germany',
    GR: 'greece',
    HU: 'hungary',
    IS: 'iceland',
    IE: 'ireland',
    IL: 'israel',
    IT: 'italy',
    LV: 'latvia',
    LT: 'lithuania',
    LU: 'luxembourg',
    MT: 'malta',
    MD: 'moldova',
    ME: 'montenegro',
    NL: 'netherlands',
    NO: 'norway',
    PL: 'poland',
    PT: 'portugal',
    RO: 'romania',
    RS: 'serbia',
    SK: 'slovakia',
    SI: 'slovenia',
    ES: 'spain',
    SE: 'sweden',
    CH: 'switzerland',
    UK: 'united-kingdom',
};

/** Language of the alarm texts that is taken from the CAP files of a country */
const XML_LANGUAGES: Record<string, string> = {
    AT: 'de-DE',
    BE: 'nl-BE',
    BA: 'bs',
    BG: 'bg',
    HR: 'hr-HR',
    CH: 'de',
    CY: 'el-GR',
    CZ: 'cs',
    DK: 'da-DK',
    EE: 'et-ET',
    FI: 'fi-FI',
    FR: 'fr-FR',
    DE: 'de-DE',
    GR: 'el-GR',
    HU: 'hu-HU',
    IS: 'is-IS',
    IE: 'en-GB',
    IL: 'he-IL',
    IT: 'it-IT',
    LV: 'lv',
    LT: 'lt',
    LU: 'de-DE',
    // Montenegro has no language here: the caller falls back to en-GB
    ME: '',
    MD: 'ro',
    MT: 'mt-MT',
    NL: 'nl-NL',
    NO: 'no',
    PL: 'po-PL',
    PT: 'pt-PT',
    RO: 'ro-RO',
    RS: 'sr',
    SK: 'sk',
    SI: 'sl',
    ES: 'es-ES',
    SE: 'sv-SE',
    UK: 'en-GB',
};

/** Returns the URL of the Atom feed of the country, or '' if the country is unknown */
export function getCountryLink(country: string): string {
    const name = FEED_NAMES[country];
    return name ? `https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-${name}` : '';
}

/** Returns the language of the alarm texts of the country ('' for Montenegro, 'en-GB' for unknown countries) */
export function getXMLLanguage(country: string): string {
    return XML_LANGUAGES[country] ?? 'en-GB';
}
