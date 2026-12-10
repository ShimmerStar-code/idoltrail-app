/** WGS84 coordinate in decimal degrees. */
export interface Coordinate {
  latitude: number
  longitude: number
}

/** Return whether the coordinate can be used for distance calculations.
 * Existing venue APIs use (0, 0) as an unknown-coordinate sentinel.
 */
export function hasKnownCoordinate(
  latitude: number | null | undefined,
  longitude: number | null | undefined
): boolean {
  return Number.isFinite(latitude) && Number.isFinite(longitude) &&
    latitude! >= -90 && latitude! <= 90 &&
    longitude! >= -180 && longitude! <= 180 &&
    (latitude !== 0 || longitude !== 0)
}

/** Great-circle surface distance in meters (Haversine, mean Earth radius).
 * This is a straight-line distance, not a walking or driving route distance.
 */
export function distanceMeters(from: Coordinate, to: Coordinate): number | null {
  if (!hasKnownCoordinate(from.latitude, from.longitude) ||
      !hasKnownCoordinate(to.latitude, to.longitude)) return null

  const radians = (degrees: number) => degrees * Math.PI / 180
  const lat1 = radians(from.latitude)
  const lat2 = radians(to.latitude)
  const dLat = lat2 - lat1
  const dLon = radians(to.longitude - from.longitude)
  const a = Math.min(1,
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2)
  return 2 * 6371008.8 * Math.asin(Math.sqrt(a))
}

/** Sort a copy by straight-line distance; entries without coordinates go last. */
export function sortByDistance<T>(
  items: readonly T[],
  origin: Coordinate,
  getCoordinate: (item: T) => Coordinate | null | undefined
): T[] {
  return items.map((item, index) => {
    const coordinate = getCoordinate(item)
    const distance = coordinate ? distanceMeters(origin, coordinate) : null
    return { item, index, distance }
  }).sort((a, b) => {
    if (a.distance === null) return b.distance === null ? a.index - b.index : 1
    if (b.distance === null) return -1
    return a.distance - b.distance || a.index - b.index
  }).map(({ item }) => item)
}
