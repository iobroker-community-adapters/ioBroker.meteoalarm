// Structures of the meteoalarm feeds, as xml2js delivers them with `explicitArray: false`:
// an element that occurs once is an object, an element that occurs several times is an array.

export type OneOrMany<T> = T | T[];

export interface AtomLink {
    $: {
        href: string;
        type?: string;
    };
}

/** One entry of the Atom feed of a country */
export interface AtomEntry {
    'cap:expires': string;
    'cap:onset': string;
    'cap:message_type'?: string;
    'cap:geocode'?: {
        valueName: string;
        value: string;
    };
    'cap:polygon'?: string;
    'cap:areaDesc'?: string;
    'cap:status'?: string;
    'cap:event'?: string;
    link: OneOrMany<AtomLink>;
}

export interface AtomFeed {
    feed?: {
        entry?: OneOrMany<AtomEntry>;
    };
}

export interface CapParameter {
    valueName: string;
    value: string;
}

/** One language block of a CAP alert */
export interface CapInfo {
    language: string;
    event: string;
    headline: string;
    description: string;
    web: string;
    onset: string;
    expires: string;
    senderName: string;
    parameter: OneOrMany<CapParameter>;
}

/** A CAP alert, as linked from the Atom feed */
export interface CapAlert {
    alert: {
        identifier: string;
        sent: string;
        msgType: string;
        references?: string;
        info: OneOrMany<CapInfo>;
    };
}

/** Alarm of the Atom feed that is relevant for the location */
export interface DetailUrl {
    id: number;
    event: string | undefined;
    url: string | undefined;
    effective: Date;
    expires: Date;
}

/** Processed alarm, as it is written into the states below alarms.<Alarm_Identifier> */
export interface AlarmEntry {
    /** msgType of the CAP alert: Alert, Update or Cancel */
    Alarm_Type: string;
    Alarm_Identifier: string;
    Alarm_Reference: string;
    Alarm_Key: string;
    Alarm_Sent: string;
    Event: string;
    Headline: string;
    Description: string;
    Link: string;
    Expires: string;
    Effective: string;
    Sender: string;
    Level: number;
    Leveltext: string;
    Type: number;
    Typetext: string;
    Icon: string;
    Color: string;
}

/** Entry of the state JSON */
export interface JsonEntry {
    Event: unknown;
    Description: unknown;
    Level: unknown;
    Effective: string;
    Icon: unknown;
    AlarmType?: unknown;
}

/** Minimal interface of the Sentry object of the sentry plugin */
export interface SentryLike {
    addBreadcrumb(breadcrumb: { category: string; message: string; level: string }): void;
    captureException(error: unknown): void;
}
