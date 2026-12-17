// Augments the globally declared ioBroker types with everything this adapter adds.
// Keep in sync with `native` in io-package.json and with admin/jsonConfig.json.
declare global {
    namespace ioBroker {
        interface AdapterConfig {
            /** Latitude of the alarm location (text, as entered) */
            lat: string;
            /** Longitude of the alarm location (text, as entered) */
            long: string;
            /** Comma separated meteoalarm region codes (EMMA_ID) of the location, e.g. "AT002,AT801" */
            geocode: string;
            /** Comma separated names of the regions in `geocode` */
            geocodeLocation: string;
            /** Two-letter code of the country of the regions, selects the feed */
            geocodeCountry: string;
            /** `lat,long` for which `geocode` was determined. If the position changes, the geocode is determined again */
            geocodeFor: string;

            noBackgroundColor: boolean;
            whiteIcons: boolean;
            noIcons: boolean;
            dayInWords: boolean;
            /** 0 - small, 1 - medium, 2 - large. Stored as string by the old admin page */
            imageSize: string | number;
            warningColorLevel1: string;
            warningColorLevel2: string;
            warningColorLevel3: string;
            warningColorLevel4: string;

            /** '0' - all levels, '1' - level 3 and higher, '2' - only level 4 */
            warningLevelSetupGeneral: string;
            warningType1: boolean;
            warningType2: boolean;
            warningType3: boolean;
            warningType4: boolean;
            warningType5: boolean;
            warningType6: boolean;
            warningType7: boolean;
            warningType8: boolean;
            warningType9: boolean;
            warningType10: boolean;
            warningType12: boolean;
            warningType13: boolean;

            notificationsType: 'None' | 'Telegram' | 'Mail' | 'Pushover' | 'Signal' | 'SynoChat';
            telegramInstanz: string;
            mailInstanz: string;
            mailAddress: string;
            pushInstanz: string;
            signalInstanz: string;
            synoInstanz: string;
            SynoChannel: string;
            showLocation: boolean;
            levelInWords: boolean;
            noDetails: boolean;
            noWarningsNotification: boolean;
            levelType: 'None' | 'Rufezeichen' | 'Kreise';

            /** '0' - all levels, '1' - level 3 and higher, '2' - only level 4 */
            warningLevelSetupNotification: string;
            warningType1Notification: boolean;
            warningType2Notification: boolean;
            warningType3Notification: boolean;
            warningType4Notification: boolean;
            warningType5Notification: boolean;
            warningType6Notification: boolean;
            warningType7Notification: boolean;
            warningType8Notification: boolean;
            warningType9Notification: boolean;
            warningType10Notification: boolean;
            warningType12Notification: boolean;
            warningType13Notification: boolean;
        }
    }
}

export {};
