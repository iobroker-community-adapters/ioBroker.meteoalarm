/**
 *
 *      ioBroker Meteoalarm Adapter
 *
 *      (c) 2019 Alexander K <blacksonj7@gmail.com>
 *
 *      MIT License
 *
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inspect } from 'node:util';

import * as utils from '@iobroker/adapter-core';
import { booleanPointInPolygon } from '@turf/boolean-point-in-polygon';
import axios from 'axios';
import moment from 'moment';
import { parseStringPromise } from 'xml2js';

import { getCountryLink, getXMLLanguage } from './lib/countries';
import { determineGeocode, parseCoordinate } from './lib/geocode';
import { getText as translate, type I18nKey } from './lib/i18n';
import { stateAttr, type AlarmStateName } from './lib/stateAttr';
import type {
    AlarmEntry,
    AtomEntry,
    AtomFeed,
    AtomLink,
    CapAlert,
    CapInfo,
    CapParameter,
    DetailUrl,
    JsonEntry,
    OneOrMany,
    SentryLike,
} from './lib/types';

/** Maximum time for one HTTP request (connect, response and body together) */
const REQUEST_TIMEOUT_MS = 30_000;
/**
 * The adapter is a scheduled one: a run that hangs blocks all following runs ("already running", issue #131).
 * So a run must never take longer than this, whatever happens.
 */
const RUN_WATCHDOG_MS = 4 * 60_000;
/** Data files of the adapter: geocodes.json (regions) and geocodes-aliases.csv */
const DATA_DIR = join(__dirname, '..', 'meteoalarm');

function toArray<T>(value: OneOrMany<T> | undefined | null): T[] {
    if (value === undefined || value === null) {
        return [];
    }
    return Array.isArray(value) ? value : [value];
}

/** Splits the configured geocode ("AT002,AT801") into the codes */
function splitCodes(geocode: string | string[] | undefined | null): string[] {
    // the old admin page stored the codes as comma separated text
    const codes = Array.isArray(geocode) ? geocode : (geocode ?? '').split(',');
    return codes.map(code => code.trim()).filter(code => code);
}

/** Text of the awareness type or level parameter, e.g. "1; wind" => "1" */
function getParameterCode(value: string): string {
    // Without ';', substring(0, -1) gives '' - as before
    return value.substring(0, value.indexOf(';'));
}

class MeteoalarmAdapter extends utils.Adapter {
    private lang: ioBroker.Languages = 'en';
    private latConfig = '';
    private longConfig = '';
    private posLatitude = 0;
    private posLongitude = 0;
    /** Codes of the regions of the location (EMMA_ID) */
    private locationArray: string[] = [];
    private geocodeLocationConfig = '';
    private geocodeCountry = '';
    private imageSizeSetup = 0;
    private urlArray: DetailUrl[] = [];
    private xmlLanguage = '';
    private readonly warnMessages: Record<string, string> = {};
    /** Identifiers of the alarms created or updated in this run */
    private readonly channelNames: string[] = [];
    /** Rows of geocodes-aliases.csv: [CODE, ALIAS_CODE, ALIAS_TYPE] */
    private csvContent: string[][] = [];
    private alarmAll: AlarmEntry[] = [];
    private urlAtom = '';
    private noOfAlarmsAtEnd = 0;
    private noOfAlarmsAtStart = 0;
    private readonly today = new Date();
    private maxAlarmLevel = 1;
    /** Identifiers of the alarms that are new in this run and must be notified */
    private notificationAlarmArray: string[] = [];
    private updateError = false;
    private sentry: SentryLike | null = null;
    private stopped = false;

    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({
            ...options,
            name: 'meteoalarm',
            useFormatDate: true,
        });

        this.on('ready', () => this.onReady());
        this.on('unload', callback => this.onUnload(callback));
    }

    private onReady(): void {
        const sentryInstance = this.getPluginInstance('sentry');
        if (sentryInstance) {
            this.sentry = sentryInstance.getSentryObject() as SentryLike;
        }

        this.setTimeout(() => {
            this.log.warn(
                `Processing took longer than ${RUN_WATCHDOG_MS / 1000} seconds. Stopped until next scheduled run.`,
            );
            this.stop0();
        }, RUN_WATCHDOG_MS);

        this.getData().catch(err => {
            if (this.stopped) {
                // the watchdog stopped the run and closed the databases
                return;
            }
            this.log.error(`Cannot process weather alarms: ${err}`);
            this.stop0();
        });
    }

    private onUnload(callback: () => void): void {
        // Timers of this.setTimeout are cleared by adapter-core
        this.stopped = true;
        callback();
    }

    /** Ends the run with exit code 0 (NO_ERROR), as all error paths did before */
    private stop0(): void {
        this.stopped = true;
        this.terminate(0);
    }

    /** Reads the given URL as text */
    private async httpGetText(url: string): Promise<string> {
        try {
            const response = await axios.get<string>(url, {
                // timeout of axios only fires if the socket is idle; the signal limits the whole request
                timeout: REQUEST_TIMEOUT_MS,
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
                responseType: 'text',
                transformResponse: (data: string) => data,
            });
            return response.data;
        } catch (err) {
            if (axios.isCancel(err)) {
                throw new Error(`no answer within ${REQUEST_TIMEOUT_MS / 1000} seconds`);
            }
            throw err;
        }
    }

    private tr(key: I18nKey): string {
        return translate(key, this.lang);
    }

    private async initialSetup(): Promise<void> {
        const systemConfig = await this.getForeignObjectAsync('system.config');
        this.lang = systemConfig?.common?.language || 'en';

        this.latConfig = this.config.lat;
        this.longConfig = this.config.long;
        this.locationArray = splitCodes(this.config.geocode);
        this.geocodeLocationConfig = this.config.geocodeLocation;
        this.geocodeCountry = this.config.geocodeCountry;
        if (!this.geocodeCountry) {
            // could be the case for the people who tested version 3.0.0: the code starts with the country
            this.geocodeCountry = this.locationArray[0]?.substring(0, 2) ?? '';
        }
        this.imageSizeSetup = Number(this.config.imageSize);

        this.log.debug('0.0 Initial setup loaded');
    }

    private async showSetupError(): Promise<void> {
        this.log.error('0.1 Please maintain country, geocode and location in setup!');
        let htmlCode = '<table style="border-collapse: collapse; width: 100%;" border="1"><tbody><tr>';
        htmlCode +=
            '<td style="width: 100%; background-color: #fc3d03;">Please maintain country and location in setup!</td></tr></tbody></table>';
        await Promise.all([
            this.setStateAsync('level', { val: 0, ack: true }),
            this.setStateAsync('htmlToday', { val: htmlCode, ack: true }),
            this.setStateAsync('noOfAlarms', { val: 0, ack: true }),
            this.setStateAsync('JSON', { val: '', ack: true }),
            this.setStateAsync('location', { val: 'Check Setup!', ack: true }),
        ]);
    }

    /**
     * Determines the geocode of the position, if the position changed since the last time.
     *
     * The old admin page did this in the browser with the button "Load geocode". JsonConfig cannot do that and a
     * scheduled instance cannot answer messages from the admin, so the adapter does it now itself and stores the
     * result in its configuration. The controller restarts the instance after that.
     *
     * @returns true if the configuration was changed, so the run must stop here
     */
    private async updateGeocodeIfNeeded(): Promise<boolean> {
        const position = `${this.latConfig},${this.longConfig}`;
        if (this.config.geocodeFor === position) {
            return false;
        }

        this.log.info(`0.2: Determining meteoalarm region(s) for the position ${position}`);
        let result;
        try {
            result = await determineGeocode(join(DATA_DIR, 'geocodes.json'), this.posLatitude, this.posLongitude);
        } catch (err) {
            this.log.error(`0.2: Cannot determine the geocode: ${err}`);
            // go on with the geocode in the configuration; the next run tries again
            return false;
        }

        if (result) {
            this.log.info(
                `0.2: Position is in the region(s) ${result.geocodeLocation} (${result.geocode}), country ${result.geocodeCountry}`,
            );
        } else if (!this.config.geocodeFor && this.locationArray.length) {
            // The geocode was determined by the old admin page, keep it
            this.log.warn(
                `0.2: No region found for the position ${position}, keeping the geocode ${this.config.geocode} of the configuration`,
            );
            result = {
                geocode: this.config.geocode,
                geocodeLocation: this.config.geocodeLocation,
                geocodeCountry: this.config.geocodeCountry,
            };
        } else {
            this.log.error(
                `0.2: Geocode could not be determined for the position ${position}. Please check if your location is shown on the map at https://meteoalarm.org. If yes, create an issue in the meteoalarm adapter and add your location data!`,
            );
            result = { geocode: '', geocodeLocation: '', geocodeCountry: '' };
        }

        await this.updateConfig({ ...result, geocodeFor: position });
        this.stopped = true;
        this.terminate('Geocode of the position stored in the configuration. The adapter restarts.', 0);
        return true;
    }

    private async getData(): Promise<void> {
        this.alarmAll = [];

        await this.initialSetup();

        const latitude = parseCoordinate(this.latConfig);
        const longitude = parseCoordinate(this.longConfig);
        if (latitude === null || longitude === null) {
            await this.showSetupError();
            return this.stop0();
        }
        this.posLatitude = latitude;
        this.posLongitude = longitude;

        if (await this.updateGeocodeIfNeeded()) {
            return;
        }

        if (!this.geocodeCountry || !this.locationArray.length) {
            await this.showSetupError();
            return this.stop0();
        }

        this.log.debug(
            `0.1 Setup found: country ${this.geocodeCountry} with geocode(s) ${this.locationArray.join(',')} for location ${
                this.geocodeLocationConfig
            } and Lat ${this.latConfig} Long ${this.longConfig}`,
        );
        if (this.sentry) {
            this.log.debug('Sentry aktiv - Breadcrumb gesetzt');
            this.sentry.addBreadcrumb({
                category: 'info',
                message: `Country ${this.geocodeCountry}, Location ${this.latConfig} - ${this.longConfig}`,
                level: 'info',
            });
        }

        this.urlAtom = getCountryLink(this.geocodeCountry);
        this.xmlLanguage = getXMLLanguage(this.geocodeCountry) || 'en-GB';
        this.log.debug(`0.3 XML Language: ${this.xmlLanguage}`);

        const checkState = await this.getStateAsync('weatherMapCountry');
        if (checkState != null) {
            this.log.debug('0.3: Cleaning up old objects');
            await this.cleanupOld();
        }

        this.csvContent = this.getCSVData();

        const temp = await this.getStateAsync('noOfAlarms');
        if (temp) {
            this.noOfAlarmsAtStart = Number(temp.val) || 0;
        }
        this.log.debug(`0.4: Existing alarm objects at adapter start: ${this.noOfAlarmsAtStart}`);

        this.log.debug('1: Parsed CSV File');

        this.log.debug(`2: Request Atom from ${this.urlAtom}`);

        let xmlAtom: string;
        try {
            xmlAtom = await this.httpGetText(this.urlAtom);
        } catch (err) {
            this.log.warn(`2.1: Atom URL ${this.urlAtom} not available - error ${err}`);
            // Stop here: going on with an empty list would delete all alarms
            return this.stop0();
        }

        if (xmlAtom) {
            this.log.debug('3: Received Atom');

            let result: AtomFeed;
            try {
                result = await parseStringPromise(xmlAtom, { explicitArray: false });
            } catch (err) {
                this.log.error(`Fehler: ${err}`);
                return this.stop0();
            }
            if (!result?.feed) {
                // Before, this crashed the adapter. Stop here: going on with an empty list would delete all alarms
                this.log.warn(`2.1: Atom URL ${this.urlAtom} delivered no feed`);
                return this.stop0();
            }

            this.log.debug('4: Process Atom');
            const newdate = moment(new Date()).local().format('DD.MM.YYYY HH:mm');
            await this.setStateAsync('lastUpdate', { val: newdate, ack: true });
            const entries = result.feed.entry;
            if (entries) {
                if (Array.isArray(entries)) {
                    this.log.debug('4.1.1: Check Entries');
                    this.checkRelevante(entries);
                } else {
                    // only one entry: xml2js delivers it as object
                    this.log.debug('4.2.1 tried to fix xml');
                    const newObject = [entries];
                    this.log.debug(
                        `4.2.2 new object after fixing: ${inspect(newObject, { showHidden: false, depth: null, colors: true })}`,
                    );
                    this.checkRelevante(newObject);
                }
            }
        }

        // continue now to request details
        let countEntries = 0;

        this.urlArray.sort((a, b) => {
            const keyA = new Date(a.effective);
            const keyB = new Date(b.effective);
            // Compare the 2 dates
            if (keyA < keyB) {
                return -1;
            }
            if (keyA > keyB) {
                return 1;
            }
            return 0;
        });

        this.log.debug('5: Processed Atom');
        const countTotalURLs = this.urlArray.length;
        this.log.debug(`5.1 Found ${countTotalURLs} URLs`);
        let countURL = 0;
        for (const urlEntry of this.urlArray) {
            countURL += 1;
            let jsonResult: CapInfo | undefined;
            let detailsType = '';
            let detailsIdentifier = '';
            let detailsReference = '';
            let detailssent = '';
            this.log.debug(`6: Request Details from URL ${countURL}: ${urlEntry.url}`);

            let xmlDetails: string | undefined;
            try {
                if (!urlEntry.url) {
                    throw new Error('no link to the CAP file');
                }
                xmlDetails = await this.httpGetText(urlEntry.url);
            } catch (err) {
                this.log.debug(`6.1: Details URL ${urlEntry.url} not valid any more - error ${err}`);
                this.updateError = true;
            }
            let typeRelevant = false;
            if (xmlDetails) {
                // Just go here if Request for Details is successful
                this.log.debug(`7: Received Details for URL ${countURL}`);

                let result: CapAlert;
                try {
                    result = await parseStringPromise(xmlDetails, { explicitArray: false });
                } catch (err) {
                    this.log.error(`Fehler: ${err}`);
                    return this.stop0();
                }

                const info = toArray(result.alert.info);
                detailsType = result.alert.msgType;
                detailsIdentifier = result.alert.identifier.replace(/\./g, ''); // remove dots
                detailssent = result.alert.sent;
                if (detailsType != 'Alert' && result.alert.references && result.alert.references != '') {
                    // references: "sender,identifier,sent" - take the identifier
                    const references = result.alert.references;
                    const indexOfFirstComma = references.indexOf(',');
                    const indexOfSecondComma = references.indexOf(',', indexOfFirstComma + 1);
                    detailsReference = references.substring(indexOfFirstComma + 1, indexOfSecondComma);
                    detailsReference = detailsReference.replace(/\./g, ''); // remove dots
                }

                for (const element of info) {
                    if (element.language == this.xmlLanguage) {
                        for (const parameter of toArray(element.parameter)) {
                            if (parameter.valueName == 'awareness_type') {
                                const awarenesstype = getParameterCode(parameter.value);
                                typeRelevant = this.checkTypeRelevant(awarenesstype, 'general');
                            }
                        }
                        jsonResult = element;
                    }
                }
            }

            if (jsonResult && typeRelevant) {
                countEntries += 1;

                this.processDetails(jsonResult, detailsType, detailsIdentifier, detailsReference, detailssent);
                this.log.debug(`8: Processed Details for Alarm ${countURL}`);
            }
            if (this.stopped) {
                return;
            }
        }
        this.log.debug(`8.1: ${countEntries} relevant alarm(s) found`);

        this.log.debug('9: Checking for duplicate alarms');
        this.log.debug(`9.0.1 alarmAll Array before removing duplicates: ${JSON.stringify(this.alarmAll)}`);

        this.checkDuplicates();

        this.notificationAlarmArray = [];
        this.log.debug('10: Create alarm states');
        for (const alarm of this.alarmAll) {
            if (this.checkRelevanceAlarmLevel(String(alarm.Level), 'general', '')) {
                await this.fillAlarm(alarm);
            }
        }
        this.log.debug('10.2: Created alarm states');

        this.log.debug('11: Cleaning up obsolete alarms');
        if (!this.updateError) {
            await this.cleanObsoleteAlarms(this.alarmAll);
            this.log.debug('11.1: Cleaned up obsolete alarms');
        }

        this.log.debug('12: Creating HTML Widget');
        let htmlCode = '';
        const JSONAll: JsonEntry[] = [];
        let warningCount = 0;
        if (this.channelNames.length >= 1) {
            htmlCode += '<table style="border-collapse: collapse; width: 100%;"><tbody>';
            for (const channelLoop of this.channelNames) {
                warningCount += 1;
                const path = `alarms.${channelLoop}`;
                let colorHTML = '';
                const event = await this.getStateAsync(`${path}.event`);
                const headline = await this.getStateAsync(`${path}.headline`);

                const description = await this.getStateAsync(`${path}.description`);
                const icon = await this.getStateAsync(`${path}.icon`);
                const color = await this.getStateAsync(`${path}.color`);
                const effectiveDate = await this.getStateAsync(`${path}.effective`);
                const expiresDate = await this.getStateAsync(`${path}.expires`);
                const level = await this.getStateAsync(`${path}.level`);
                const alarmType = await this.getStateAsync(`${path}.typeText`);

                if (color?.val) {
                    if (!this.config.noBackgroundColor) {
                        colorHTML = `background-color: ${color.val as string}`;
                    }
                }

                if (level?.val) {
                    if (Number(level.val) > this.maxAlarmLevel) {
                        this.maxAlarmLevel = Number(level.val);
                    }
                }

                if (!this.config.noIcons) {
                    // Dummy cell to move picture away from the left side
                    htmlCode += `<tr><td style="width: 1%; border-style: none; ${colorHTML}"></td>`;
                    htmlCode += `<td style="width: 9%; border-style: none; ${colorHTML}">`;
                    htmlCode += '<img style="display:block;"';
                    let imageSize = '';
                    if (icon?.val) {
                        switch (this.imageSizeSetup) {
                            case 0:
                                imageSize = ' width="20" height="20"';
                                break;
                            case 1:
                                imageSize = ' width="35" height="35"';
                                break;
                            case 2:
                                imageSize = ' width="50" height="50"';
                                break;
                            default:
                                imageSize = ' width="35" height="35"';
                                break;
                        }

                        htmlCode += imageSize;

                        htmlCode += ` alt="Warningimmage" src="${icon.val as string}"/>`;
                    }
                    htmlCode += '</td>';
                }

                htmlCode += `<td style="width: 90%; border-style: none; ${colorHTML}">`;
                if (headline?.val) {
                    this.log.debug(`12.1: Added Alarm to widget for ${headline.val as string}`);
                    htmlCode += `<h4 style = "margin-top: 5px;margin-bottom: 1px;">${headline.val as string}: `;
                }
                if (effectiveDate?.val && expiresDate?.val) {
                    htmlCode += `${this.getAlarmTime(String(effectiveDate.val), String(expiresDate.val))}</h4>`;
                }
                if (description?.val) {
                    htmlCode += description.val as string;
                }

                htmlCode += '</td></tr>';
                if (effectiveDate?.val && expiresDate?.val) {
                    JSONAll.push({
                        Event: event?.val,
                        Description: description?.val,
                        Level: level?.val,
                        Effective: this.getAlarmTime(String(effectiveDate.val), String(expiresDate.val)),
                        Icon: icon?.val,
                        AlarmType: alarmType?.val,
                    });
                }
            }
        } else {
            // No Alarm Found
            htmlCode += '<table style="border-collapse: collapse; width: 100%;"><tbody>';
            htmlCode += '<tr><td style= "border-style: none; ';
            if (!this.config.noBackgroundColor) {
                htmlCode += `background-color: ${this.getColor('1')}`;
            }
            htmlCode += `">${this.getLevelName('1')}`;
            htmlCode += '</td></tr>';
            this.maxAlarmLevel = 1;
        }

        if (htmlCode) {
            htmlCode += '</tbody></table>';
        }

        // Check if no alarms are found, then add "no alarm found"
        if (JSONAll.length == 0) {
            JSONAll.push({
                Event: '',
                Description: this.getLevelName('1'),
                Level: '1',
                Effective: '',
                Icon: '',
            });
        }

        this.noOfAlarmsAtEnd = warningCount;
        await Promise.all([
            this.setStateAsync('level', { val: this.maxAlarmLevel, ack: true }),
            this.setStateAsync('htmlToday', { val: htmlCode, ack: true }),
            this.setStateAsync('location', { val: this.geocodeLocationConfig, ack: true }),
            this.setStateAsync('link', { val: this.urlAtom, ack: true }),
            this.setStateAsync('color', { val: this.getColor(this.maxAlarmLevel.toString()), ack: true }),
            this.setStateAsync('noOfAlarms', { val: warningCount, ack: true }),
            this.setStateAsync('JSON', { val: JSON.stringify(JSONAll), ack: true }),
        ]);
        this.log.debug('13: Set State for Widget');

        this.log.debug('14: Processing notifications');
        // Important, also go in there if no notifications are valid, because it could be that we need to trigger the "All warnings done" message
        await this.processNotifications(this.alarmAll);

        this.log.debug('15: All Done');
        if (this.geocodeLocationConfig) {
            this.log.info(
                `15.1: Updated Weather Alarms for ${this.geocodeLocationConfig} -> ${warningCount} alarm(s) found`,
            );
        }

        this.stopped = true;
        // Without an exit code, this ends with ADAPTER_REQUESTED_TERMINATION (11) - as before
        this.terminate('All data processed. Adapter stopped until next scheduled process.');
    }

    private checkDuplicates(): void {
        const alarmAllChecked: AlarmEntry[] = [];

        // 1. check for duplicate entries of type Alarm with the same Type, Level, Onset and Expires Date -> saved in Alarm_Key
        for (const alarm of this.alarmAll) {
            if (alarm.Alarm_Type == 'Alert') {
                const check = alarmAllChecked.some(item => item.Alarm_Key === alarm.Alarm_Key);
                if (!check) {
                    alarmAllChecked.push(alarm);
                }
            } else {
                alarmAllChecked.push(alarm);
            }
        }

        this.alarmAll = alarmAllChecked;
        this.log.debug(`9.1 Finished checking alerts - ${this.alarmAll.length} relevant alarm(s)`);
    }

    /**
     * Converts a CAP polygon "lat,long lat,long ..." into [long, lat] pairs.
     *
     * Kept as it was: the last pair of the string is not taken, instead the one before it is repeated.
     * As the CAP polygon is closed (last pair = first pair), the polygon stays the same.
     */
    private static createPolyDataString(PolyDataToConvert: string): [string, string][] {
        const result: [string, string][] = [];
        let lat = '';
        let long = '';
        let lengthpolyDataToConvert: number;
        do {
            const loc = PolyDataToConvert.indexOf(' ');
            const countComma = (PolyDataToConvert.match(/,/g) || []).length;
            lengthpolyDataToConvert = PolyDataToConvert.length;
            const tempString = PolyDataToConvert.substring(0, loc);
            let locComma = tempString.indexOf(',');

            if (countComma > 1) {
                // still multiple objects
                PolyDataToConvert = PolyDataToConvert.substring(loc + 1, lengthpolyDataToConvert);

                long = tempString.substring(locComma + 1, tempString.length);
                lat = tempString.substring(0, locComma);
                result.push([long, lat]);
            } else {
                //last object
                locComma = tempString.indexOf(',');
                const longLast = PolyDataToConvert.substring(locComma + 1, PolyDataToConvert.length);
                const latLast = PolyDataToConvert.substring(0, locComma);
                if (longLast != long && latLast != lat) {
                    result.push([long, lat]);
                }
                PolyDataToConvert = '';
            }

            lengthpolyDataToConvert = PolyDataToConvert.length;
        } while (lengthpolyDataToConvert > 1);

        return result;
    }

    private checkIfInPoly(polyData: string): boolean {
        const ring = MeteoalarmAdapter.createPolyDataString(polyData).map(([long, lat]): [number, number] => [
            Number(long),
            Number(lat),
        ]);
        // turf 7 needs a closed ring; turf 6 closed it itself
        if (ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) {
            ring.push([ring[0][0], ring[0][1]]);
        }
        if (ring.length < 4) {
            this.log.debug(`4.1.3: Ignored invalid polygon ${polyData}`);
            return false;
        }

        try {
            return booleanPointInPolygon([this.posLongitude, this.posLatitude], {
                type: 'Polygon',
                coordinates: [ring],
            });
        } catch (err) {
            this.log.debug(`4.1.3: Ignored invalid polygon ${polyData}: ${err}`);
            return false;
        }
    }

    private checkRelevante(entries: AtomEntry[]): void {
        let i = 0;
        const now = new Date();
        for (const element of entries) {
            const expiresDate = new Date(element['cap:expires']);
            const effectiveDate = new Date(element['cap:onset']);
            let messagetype = '';
            let messagetypeRelevant = false;
            if (element['cap:message_type']) {
                messagetype = element['cap:message_type'];
            }
            // Ignore Cancels
            if (messagetype == 'Alert') {
                // show Alert only if no Update and no cancel found
                messagetypeRelevant = true;
            }
            if (messagetype == 'Update') {
                // Show all updates
                messagetypeRelevant = true;
            }

            let locationRelevant = false;

            if (element['cap:geocode']?.valueName) {
                locationRelevant = this.checkLocation(element['cap:geocode'].valueName, element['cap:geocode'].value);
            }
            if (element['cap:polygon']) {
                // found polygon
                const polygon = element['cap:polygon'];

                const areaDesc = element['cap:areaDesc'] || '';

                locationRelevant = this.checkIfInPoly(polygon);

                if (locationRelevant) {
                    this.log.debug(`4.1.2: Found relevant polygon warning for location ${areaDesc}`);
                }
            }

            const statusRelevant = element['cap:status'] == 'Actual';

            const given = moment(effectiveDate);
            const current = moment().startOf('day');
            const daysDifference = moment.duration(given.diff(current)).asDays();
            const dateRelevant = expiresDate >= now && daysDifference < 2;

            const eventType = element['cap:event'];

            if (locationRelevant && dateRelevant && statusRelevant && messagetypeRelevant) {
                let detailsLink: string | undefined;
                for (const link of toArray<AtomLink>(element.link)) {
                    if (link.$?.type == 'application/cap+xml') {
                        detailsLink = link.$.href;
                    }
                }

                this.log.debug(`4.2: Warning found: ${detailsLink} of message type ${messagetype}`);

                this.urlArray.push({
                    id: i,
                    event: eventType,
                    url: detailsLink,
                    effective: effectiveDate,
                    expires: expiresDate,
                });

                i += 1;
            }
        }
        this.log.debug(`4.2: Checked relevance, found ${this.urlArray.length} relevant alarms`);
    }

    private checkLocation(type: string, locationValue: string): boolean {
        //check which type it is and if it is relevant for us
        if (type == 'EMMA_ID') {
            return this.locationArray.includes(locationValue);
        }

        let successful = false;
        for (const row of this.csvContent) {
            if (this.locationArray.includes(row[0]) && row[2] == type) {
                if (locationValue == row[1]) {
                    successful = true;
                }
            }
        }
        return successful;
    }

    private getAlarmTime(onset: string, expires: string): string {
        const expiresDate = new Date(expires);
        const onsetDate = new Date(onset);
        let dateString: string;
        const expiresDay = moment(expires).locale(this.lang).format('ddd');
        const onsetDay = moment(onset).locale(this.lang).format('ddd');

        if (expiresDate.toDateString() == onsetDate.toDateString()) {
            if (this.config.dayInWords) {
                dateString = `${this.dateDifferenceInWord(onsetDate)} ${MeteoalarmAdapter.getDateFormatedShort(
                    onset,
                )} - ${MeteoalarmAdapter.getDateFormatedShort(expires)}`;
            } else {
                dateString = `${onsetDay} ${MeteoalarmAdapter.getDateFormatedShort(onset)} - ${MeteoalarmAdapter.getDateFormatedShort(expires)}`;
            }
        } else {
            if (this.config.dayInWords) {
                dateString = `${this.dateDifferenceInWord(onsetDate)} ${MeteoalarmAdapter.getDateFormatedShort(
                    onset,
                )} - ${this.dateDifferenceInWord(expiresDate)} ${MeteoalarmAdapter.getDateFormatedShort(expires)}`;
            } else {
                dateString = `${onsetDay} ${MeteoalarmAdapter.getDateFormatedShort(onset)} - ${expiresDay} ${MeteoalarmAdapter.getDateFormatedShort(expires)}`;
            }
        }

        return dateString;
    }

    private static getDateFormatedShort(dateTimeString: string): string {
        return new Date(dateTimeString).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    private static isSameDay(a: Date, b: Date): boolean {
        return a.getFullYear() == b.getFullYear() && a.getMonth() == b.getMonth() && a.getDate() == b.getDate();
    }

    private dateDifferenceInWord(inputDate: Date): string {
        const today = this.today;
        const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
        const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);

        if (MeteoalarmAdapter.isSameDay(today, inputDate)) {
            return this.tr('today');
        }
        if (MeteoalarmAdapter.isSameDay(yesterday, inputDate)) {
            return this.tr('yesterday');
        }
        if (MeteoalarmAdapter.isSameDay(tomorrow, inputDate)) {
            return this.tr('tomorrow');
        }
        return moment(inputDate).locale(this.lang).format('ddd');
    }

    private async cleanupOld(): Promise<void> {
        await Promise.all([
            this.deleteChannelAsync('today'),
            this.deleteChannelAsync('tomorrow'),
            this.deleteStateAsync('weatherMapCountry'),
        ]);
    }

    private async cleanObsoleteAlarms(allAlarms: AlarmEntry[]): Promise<void> {
        const channels = await this.getChannelsOfAsync('alarms');
        for (const channel of channels) {
            const name = channel.common.name as string;
            // check if the alarm is included in the new alarms
            const check = allAlarms.some(item => item.Alarm_Identifier === name);
            if (!check) {
                this.log.debug(`11.0.2: Alarm ${name} will be deleted.`);
                await this.deleteChannelAsync('alarms', name);
                this.log.debug(`11.0.3: After delete alarm ${name}`);
            }
        }
    }

    /** Reads geocodes-aliases.csv: maps other region codes (NUTS2, NUTS3, ...) to the EMMA_IDs */
    private getCSVData(): string[][] {
        // Simple CSV: three columns, no quotes. The header row is kept, as before
        return readFileSync(join(DATA_DIR, 'geocodes-aliases.csv'), 'utf8')
            .split(/\r?\n/)
            .filter(line => line)
            .map(line => line.split(','));
    }

    private async processNotifications(alarms: AlarmEntry[]): Promise<void> {
        if (this.notificationAlarmArray.length >= 1) {
            this.log.debug(
                `14.1: Notifications available for alarms: ${inspect(this.notificationAlarmArray, { showHidden: false, depth: null, colors: true })}`,
            );
        }
        this.log.debug(
            `14.1.0 Details: noofAlarmsAtStart: ${this.noOfAlarmsAtStart}, noofAlarmsatEnd: ${this.noOfAlarmsAtEnd} , noWarningsSetupActive: ${this.config.noWarningsNotification}`,
        );

        for (const identifier of this.notificationAlarmArray) {
            for (const alarm of alarms) {
                if (alarm.Alarm_Identifier != identifier) {
                    continue;
                }
                let tempDate = '';
                if (alarm.Effective && alarm.Expires) {
                    tempDate = this.getAlarmTime(alarm.Effective, alarm.Expires);
                }
                let region = '';
                if (this.config.showLocation) {
                    region = ` - ${this.geocodeLocationConfig}`;
                }

                const notificationLevel = this.getNotificationLevel(alarm.Level);
                const notificationText = MeteoalarmAdapter.prepareNotificationText(
                    alarm.Headline,
                    alarm.Description,
                    tempDate,
                    region,
                    notificationLevel,
                );
                const typeRelevant = this.checkTypeRelevant(String(alarm.Type), 'notification');
                this.log.debug(`14.1.1 Type relevant: ${typeRelevant}`);
                if (
                    this.checkRelevanceAlarmLevel(alarm.Level, 'notification', alarm.Alarm_Identifier) &&
                    typeRelevant
                ) {
                    await this.setStateAsync('notification', { val: notificationText, ack: true });
                    this.sendNotification(
                        alarm.Headline,
                        alarm.Description,
                        tempDate,
                        region,
                        notificationLevel,
                        alarm.Alarm_Identifier,
                        alarm.Alarm_Type,
                    );
                }
            }
        }

        if (this.noOfAlarmsAtStart >= 1 && this.noOfAlarmsAtEnd == 0 && this.config.noWarningsNotification) {
            // all Alarms Ended notification should be sent
            this.log.debug('14.1.1: Warning for "All warnings ended" sent');
            let region = '';
            if (this.config.showLocation) {
                region = ` - ${this.geocodeLocationConfig}`;
            }
            const notificationLevel = this.getNotificationLevel(1);
            const notificationText = `${notificationLevel + region}: ${this.tr('warningsLifted')}`;
            this.sendMessage('', notificationText, '');
            await this.setStateAsync('notification', { val: notificationText, ack: true });
        }
    }

    private static prepareNotificationText(
        headline: string,
        description: string,
        date: string,
        region: string,
        level: string,
    ): string {
        return `${level + headline + region} (${date}) ${description}`;
    }

    private sendNotification(
        headline: string,
        description: string,
        date: string,
        region: string,
        levelText: string,
        identifier: string,
        type: string,
    ): void {
        let notificationText = '';
        let descriptionText = '';
        let typeText = '';
        if (type == 'Update') {
            if (this.config.levelInWords) {
                typeText = ` ${this.tr('update')}: `;
            } else {
                typeText = `${this.tr('update')}: `;
            }
        } else {
            if (this.config.levelInWords) {
                typeText = `: ${typeText}`;
            }
        }
        if (!this.config.noDetails) {
            descriptionText = description;
        }

        switch (this.config.notificationsType) {
            case 'None':
                // Do nothing
                break;
            case 'Telegram':
                // Kept as it was: notificationsType is always set here, so the second format is never used
                if (this.config.notificationsType) {
                    notificationText = `<b>${typeText}${headline}${region}</b>\r\n${levelText}\r\n${descriptionText}\r\n${date}`;
                } else {
                    notificationText = `${levelText}<b>${typeText}${headline}${region}</b>\r\n (${date}) \r\n${descriptionText}`;
                }
                break;
            case 'Mail':
                notificationText = `${levelText + typeText + headline + region} (${date}) `;
                descriptionText = description;
                break;
            case 'Pushover':
            case 'Signal':
            case 'SynoChat':
                notificationText = `${levelText + typeText + headline + region} (${date}) ${descriptionText}`;
                break;
            default:
                //Do nothing
                break;
        }

        this.sendMessage(identifier, notificationText, descriptionText);
    }

    private checkRelevanceAlarmLevel(
        alarmlevel: string | number,
        type: 'general' | 'notification',
        identifier: string,
    ): boolean {
        let typeRelevant = false;
        const alarmlevelInt = parseInt(String(alarmlevel), 10);
        const setup = String(
            type == 'notification' ? this.config.warningLevelSetupNotification : this.config.warningLevelSetupGeneral,
        );

        switch (setup) {
            case '0':
                typeRelevant = true;
                break;
            case '1':
                typeRelevant = alarmlevelInt >= 3;
                break;
            case '2':
                typeRelevant = alarmlevelInt == 4;
                break;
            default:
                this.log.debug(
                    `${type == 'notification' ? '14.1.1' : '10.1.1'}: Type not found -> no check for relevance possible`,
                );
                break;
        }
        this.log.debug(
            `10.1.2: Alarm ${identifier} with level ${alarmlevel} relevant for ${type}: ${typeRelevant} (setting: ${setup})`,
        );
        return typeRelevant;
    }

    private getNotificationLevel(level: number): string {
        let notificationText = '';
        if (this.config.levelType == 'Rufezeichen') {
            switch (level) {
                case 2:
                    notificationText += '❗';
                    break;
                case 3:
                    notificationText += '❗❗';
                    break;
                case 4:
                    notificationText += '❗❗❗';
                    break;
                default:
                    break;
            }
        } else if (this.config.levelType == 'Kreise') {
            switch (level) {
                case 1:
                    notificationText += '🟢 ';
                    break;
                case 2:
                    notificationText += '🟡 ';
                    break;
                case 3:
                    notificationText += '🟠 ';
                    break;
                case 4:
                    notificationText += '🔴 ';
                    break;
                default:
                    break;
            }
        }

        if (this.config.levelInWords) {
            notificationText += `${this.tr('warninglevel')} ${level}/4`;
        }

        return notificationText;
    }

    private sendMessage(identifier: string, content: string, subject: string): void {
        let sentMessage = false;
        let instanceMissing = false;
        switch (this.config.notificationsType) {
            case 'None':
                // Do nothing
                break;
            case 'Telegram':
                if (this.config.telegramInstanz) {
                    this.sendTo(this.config.telegramInstanz, 'send', {
                        text: content,
                        parse_mode: 'HTML',
                    });
                    sentMessage = true;
                } else {
                    instanceMissing = true;
                }
                break;
            case 'Mail':
                if (this.config.mailInstanz) {
                    if (this.config.mailAddress != '') {
                        this.sendTo(this.config.mailInstanz, {
                            to: this.config.mailAddress, // comma separated multiple recipients.
                            subject: content,
                            text: subject,
                        });
                        sentMessage = true;
                    } else {
                        this.log.warn(
                            '14.3: Please maintain an email address for the warning notification, or deactivate mail.',
                        );
                    }
                } else {
                    instanceMissing = true;
                }
                break;
            case 'Pushover':
                if (this.config.pushInstanz) {
                    this.sendTo(this.config.pushInstanz, content);
                    sentMessage = true;
                } else {
                    instanceMissing = true;
                }
                break;
            case 'SynoChat':
                if (this.config.synoInstanz) {
                    const state = `${this.config.synoInstanz}.${this.config.SynoChannel}.message`;
                    this.setForeignStateAsync(state, content).catch(err =>
                        this.log.warn(`14.3: Cannot write ${state}: ${err}`),
                    );
                    sentMessage = true;
                } else {
                    instanceMissing = true;
                }
                break;
            case 'Signal':
                if (this.config.signalInstanz) {
                    this.sendTo(this.config.signalInstanz, 'send', {
                        text: content,
                    });
                    sentMessage = true;
                } else {
                    instanceMissing = true;
                }
                break;
            default:
                //Do nothing
                break;
        }
        if (sentMessage) {
            if (identifier != '') {
                this.log.debug(`14.3: Sent ${this.config.notificationsType} message for alarm ${identifier}`);
            } else {
                this.log.debug(`14.3: Sent ${this.config.notificationsType} message`);
            }
        }
        if (instanceMissing) {
            this.log.warn(`14.3: No instance in setup maintained for ${this.config.notificationsType}!`);
        }
    }

    private processDetails(
        content: CapInfo,
        detailsType: string,
        detailsIdentifier: string,
        detailsReference: string,
        detailssent: string,
    ): void {
        let type = '';
        let level = '';
        for (const element of toArray<CapParameter>(content.parameter)) {
            if (element.valueName == 'awareness_type') {
                type = getParameterCode(element.value);
            }
            if (element.valueName == 'awareness_level') {
                level = getParameterCode(element.value);
            }
        }

        let Warnung_img = '';
        if (level != '1') {
            if (this.config.whiteIcons) {
                Warnung_img += '/meteoalarm.admin/icons/white/';
            } else {
                Warnung_img += '/meteoalarm.admin/icons/black/';
            }
            Warnung_img += `t${type}.png`;
        }

        this.alarmAll.push({
            Alarm_Type: detailsType,
            Alarm_Identifier: detailsIdentifier,
            Alarm_Reference: detailsReference,
            Alarm_Key: `${detailsType}-${Number(level)}-${content.onset}-${content.expires}`,
            Alarm_Sent: detailssent,
            Event: content.event,
            Headline: content.headline,
            Description: content.description,
            Link: content.web,
            Expires: content.expires,
            Effective: content.onset,
            Sender: content.senderName,
            Level: Number(level),
            Leveltext: this.getLevelName(level),
            Type: Number(type),
            Typetext: this.getTypeName(type),
            Icon: Warnung_img,
            Color: this.getColor(level),
        });
    }

    private async fillAlarm(alarm: AlarmEntry): Promise<void> {
        const path = `alarms.${alarm.Alarm_Identifier}`;
        await this.createAlarms(alarm.Alarm_Identifier, alarm.Alarm_Identifier);
        if (alarm.Alarm_Type == 'Alert') {
            await this.localCreateState(`${path}.updateIdentifier`, 'updateIdentifier', '');
        } else if (alarm.Alarm_Type == 'Update') {
            await this.localCreateState(`${path}.updateIdentifier`, 'updateIdentifier', alarm.Alarm_Reference);
        }

        await this.localCreateState(`${path}.event`, 'event', alarm.Event);
        await this.localCreateState(`${path}.headline`, 'headline', alarm.Headline);
        await this.localCreateState(`${path}.description`, 'description', alarm.Description);
        await this.localCreateState(`${path}.link`, 'link', alarm.Link);
        await this.localCreateState(`${path}.expires`, 'expires', alarm.Expires);
        await this.localCreateState(`${path}.effective`, 'effective', alarm.Effective);
        await this.localCreateState(`${path}.sender`, 'sender', alarm.Sender);
        await this.localCreateState(`${path}.level`, 'level', alarm.Level);
        await this.localCreateState(`${path}.levelText`, 'levelText', alarm.Leveltext);
        await this.localCreateState(`${path}.type`, 'type', alarm.Type);
        await this.localCreateState(`${path}.typeText`, 'typeText', alarm.Typetext);
        await this.localCreateState(`${path}.icon`, 'icon', alarm.Icon);
        await this.localCreateState(`${path}.color`, 'color', alarm.Color);
        await this.localCreateState(`${path}.sent`, 'sent', alarm.Alarm_Sent);
    }

    private errorHandling(codePart: string, error: Error, suppressFrontendLog?: boolean): void {
        if (!suppressFrontendLog) {
            this.log.error(`[${codePart}] error: ${error.message}, stack: ${error.stack}`);
        }
        this.sentry?.captureException(error);
    }

    private async localCreateState(
        state: string,
        name: AlarmStateName,
        value: ioBroker.StateValue | undefined,
    ): Promise<void> {
        try {
            // Try to get details from state lib, if not use defaults. throw warning if states is not known in attribute list
            const attr = stateAttr[name];
            if (attr === undefined) {
                const warnMessage = `State attribute definition missing for ${name}`;
                if (this.warnMessages[name] !== warnMessage) {
                    this.warnMessages[name] = warnMessage;
                    this.log.warn(warnMessage);
                }
            }
            const writable = attr?.write || false;
            const stateName = attr?.name || name;
            const role = attr?.role || 'state';
            const type = attr?.type || 'mixed';
            const unit = attr?.unit || '';

            await this.setObjectNotExistsAsync(state, {
                type: 'state',
                common: {
                    name: stateName,
                    role,
                    type,
                    unit,
                    read: true,
                    write: writable,
                },
                native: {},
            });

            // Ensure name changes are propagated
            await this.extendObjectAsync(state, {
                type: 'state',
                common: {
                    name: stateName,
                    type, // Also update types t solve log error's and  attribute changes
                },
            });

            // Only set value if input != null
            if (value !== null) {
                // undefined (attribute missing in the CAP file) was written as null before
                await this.setStateAsync(state, { val: value ?? null, ack: true });
            }
        } catch (error) {
            this.errorHandling('localCreateState', error);
        }
    }

    private async createAlarms(AlarmIdentifier: string, notificationReference: string): Promise<void> {
        const path = `alarms.${AlarmIdentifier}`;
        // avoid duplicate entries in widget - sometimes the same alarm is sent twice from weather agencies
        if (!this.channelNames.includes(AlarmIdentifier)) {
            this.channelNames.push(AlarmIdentifier);
        }
        const obj = await this.getObjectAsync(path);

        if (!obj) {
            this.log.debug(`10.1: Added Alert Notification for ${notificationReference}`);
            this.notificationAlarmArray.push(notificationReference);
        }

        await Promise.all([
            this.setObjectNotExistsAsync('alarms', {
                common: {
                    name: 'Alarms',
                },
                type: 'device',
                native: {},
            }),

            this.setObjectNotExistsAsync(path, {
                common: {
                    name: AlarmIdentifier,
                },
                type: 'channel',
                native: {},
            }),
        ]);
    }

    private getTypeName(type: string): string {
        switch (type) {
            case '1':
            case '2':
            case '3':
            case '4':
            case '5':
            case '6':
            case '7':
            case '8':
            case '9':
            case '10':
            case '12':
            case '13':
                return this.tr(`typeDesc${type}`);
            case '11':
                return 'Unknown';
            case '0':
                return '';
            default:
                return 'undefined';
        }
    }

    private checkTypeRelevant(warntype: string, checkType: 'general' | 'notification'): boolean {
        switch (warntype) {
            case '1':
            case '2':
            case '3':
            case '4':
            case '5':
            case '6':
            case '7':
            case '8':
            case '9':
            case '10':
            case '12':
            case '13': {
                const key = (
                    checkType == 'general' ? `warningType${warntype}` : `warningType${warntype}Notification`
                ) as keyof ioBroker.AdapterConfig;
                return !!this.config[key];
            }
            case '11':
                // unknown type: always relevant (was the text 'Unknown' before)
                return true;
            case '0':
                return false;
            default:
                this.log.warn(
                    checkType == 'general'
                        ? `No configuration found for type ${warntype}`
                        : `No configuration found for notification alert type ${warntype}`,
                );
                return true;
        }
    }

    private getLevelName(level: string): string {
        switch (level) {
            case '1':
            case '2':
            case '3':
            case '4':
                return this.tr(`levelDesc${level}`);
            default:
                return 'undefined';
        }
    }

    private getColor(level: string): string {
        switch (level) {
            case '1':
                // Green
                return this.config.warningColorLevel1;
            case '2':
                // Yellow
                return this.config.warningColorLevel2;
            case '3':
                // Orange
                return this.config.warningColorLevel3;
            case '4':
                // Red
                return this.config.warningColorLevel4;
            default:
                return '';
        }
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new MeteoalarmAdapter(options);
} else {
    // otherwise start the instance directly
    (() => new MeteoalarmAdapter())();
}
