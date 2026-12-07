// WGS84 (GPS) -> the map's grid in metres (x = column, z = row, as the scene's x and z): a quadratic fitted to pyproj's
// EPSG:4326 -> 23700 turned by THETA (scripts/aoi.py) by scripts/geo_fit.py; under 1 mm off over the map and 1 km round it.
const LON0 = 19.0535, LAT0 = 47.4985, KU = 10.120222, KV = 15.03809;
const CX = [5077.999969, 4898.347968, 0.045765, 5576.075250, -7.000980, 3.118303];
const CZ = [3558.000105, -5537.277809, -0.051657, 4932.668748, -6.192427, -3.525464];

export function wgsToGrid(lon: number, lat: number): [number, number] {
  const u = (lon - LON0) * KU, v = (lat - LAT0) * KV;
  const f = (c: number[]) => c[0] + v * (c[1] + v * c[2]) + u * (c[3] + v * c[4] + u * c[5]);
  return [f(CX), f(CZ)];
}
