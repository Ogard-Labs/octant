import {
  CANVAS_MAP_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasMapBlock,
} from "@octant/contracts/canvas";

/**
 * Worked map example returned by Canvas `describe` for the `map` kind so an
 * author sees numbered stops, routes referencing markers by id, and notes.
 */
export function kyotoRouteMapExample(): CanvasMapBlock {
  return decodeCanvasBlock({
    blockId: "kyoto-route",
    schemaVersion: CANVAS_MAP_SCHEMA_VERSION,
    kind: "map",
    title: "Two days in Kyoto",
    subtitle: "Six stops from Fushimi Inari to Arashiyama",
    markers: [
      {
        markerId: "fushimi-inari",
        label: "Fushimi Inari Taisha",
        lat: 34.9671,
        lng: 135.7727,
        order: 1,
        note: "Start at 07:00 before the tour groups; full loop takes 2 hours.",
        tone: "success",
        category: "Shrine",
      },
      {
        markerId: "kiyomizu-dera",
        label: "Kiyomizu-dera",
        lat: 34.9949,
        lng: 135.785,
        order: 2,
        note: "Walk down Sannenzaka afterwards.",
        tone: "success",
        category: "Temple",
      },
      {
        markerId: "gion-yasaka",
        label: "Gion and Yasaka Shrine",
        lat: 35.0037,
        lng: 135.7785,
        order: 3,
        note: "Best at dusk.",
        tone: "success",
      },
      {
        markerId: "nishiki-market",
        label: "Nishiki Market",
        lat: 35.005,
        lng: 135.7649,
        order: 4,
        note: "Lunch on day 2; most stalls close at 17:00.",
        tone: "info",
        category: "Food",
      },
      {
        markerId: "kinkaku-ji",
        label: "Kinkaku-ji",
        lat: 35.0394,
        lng: 135.7292,
        order: 5,
        note: "Opens at 09:00.",
        tone: "info",
      },
      {
        markerId: "arashiyama",
        label: "Arashiyama Bamboo Grove",
        lat: 35.017,
        lng: 135.6713,
        order: 6,
        note: "End here; the river walk is quiet after 16:00.",
        tone: "info",
      },
    ],
    routes: [
      {
        routeId: "day-1",
        label: "Day 1 east side",
        markerIds: ["fushimi-inari", "kiyomizu-dera", "gion-yasaka"],
        style: "solid",
        tone: "success",
        distanceLabel: "6.2 km",
        durationLabel: "Half day",
      },
      {
        routeId: "day-2",
        label: "Day 2 central to west",
        markerIds: ["nishiki-market", "kinkaku-ji", "arashiyama"],
        style: "dashed",
        tone: "info",
        distanceLabel: "11.4 km",
        durationLabel: "Full day",
      },
    ],
  }) as CanvasMapBlock;
}

export function mapExamples(): Readonly<Record<string, CanvasMapBlock>> {
  return {
    "route-itinerary": kyotoRouteMapExample(),
  };
}
