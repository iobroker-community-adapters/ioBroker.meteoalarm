import { readFile } from 'node:fs/promises';
import { booleanPointInPolygon } from '@turf/boolean-point-in-polygon';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';

interface RegionProperties {
    /** EMMA_ID of the region, e.g. "AT002" */
    code: string;
    country: string;
    name: string;
    type: string;
}

export interface GeocodeResult {
    /** Comma separated codes of all regions that contain the position, e.g. "AT002,AT801" */
    geocode: string;
    /** Comma separated names of these regions, e.g. "Vorarlberg, Bludenz" */
    geocodeLocation: string;
    /** Country of the last region found */
    geocodeCountry: string;
}

/**
 * Finds the meteoalarm regions that contain the given position.
 *
 * This was done by the old admin page in the browser ("Load geocode"). The result has the same format,
 * because it is stored in the same attributes of the instance configuration.
 *
 * @param fileName path of geocodes.json (34 MB, so it is only read when the position changes)
 * @param latitude latitude of the position
 * @param longitude longitude of the position
 * @returns the regions, or null if no region contains the position
 */
export async function determineGeocode(
    fileName: string,
    latitude: number,
    longitude: number,
): Promise<GeocodeResult | null> {
    const regions = JSON.parse(await readFile(fileName, 'utf8')) as FeatureCollection<
        Polygon | MultiPolygon,
        RegionProperties
    >;

    const codes: string[] = [];
    const names: string[] = [];
    let country = '';
    const point: [number, number] = [longitude, latitude];

    for (const region of regions.features) {
        // MultiPolygons (regions with islands) must be checked as such, see issue #201
        if (booleanPointInPolygon(point, region)) {
            codes.push(region.properties.code);
            names.push(region.properties.name);
            country = region.properties.country;
        }
    }

    if (!codes.length) {
        return null;
    }

    return {
        geocode: codes.join(','),
        geocodeLocation: names.join(', '),
        geocodeCountry: country,
    };
}

/** Parses a latitude or longitude as entered in the configuration ("47.2" or "47,2") */
export function parseCoordinate(value: string | number | undefined | null): number | null {
    if (value === undefined || value === null || value === '') {
        return null;
    }
    const num = typeof value === 'number' ? value : parseFloat(String(value).trim().replace(',', '.'));
    return Number.isFinite(num) ? num : null;
}
