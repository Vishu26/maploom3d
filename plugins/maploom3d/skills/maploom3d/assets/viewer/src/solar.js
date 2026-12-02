const DEG = Math.PI/180;

// Solar coordinates in the campus world frame. UTC and longitude determine the
// hour angle independently of the viewer's time zone and of daylight saving time.
export function solarPosition(date, latitudeDegrees, longitudeDegrees) {
  const days = date.getTime() / 86400000 - 10957.5; // Days since J2000 noon.
  const anomaly = (357.528 + 0.9856003 * days) * DEG;
  const longitude =
    (280.46 +
      0.9856474 * days +
      1.915 * Math.sin(anomaly) +
      0.02 * Math.sin(2 * anomaly)) *
    DEG;
  const obliquity = (23.439 - 0.0000004 * days) * DEG;
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(longitude));
  const rightAscension = Math.atan2(
    Math.cos(obliquity) * Math.sin(longitude),
    Math.cos(longitude),
  );
  const angle =
    (280.46061837 + 360.98564736629 * days + longitudeDegrees) * DEG - rightAscension;
  const latitude = latitudeDegrees * DEG;
  const meridian = Math.cos(declination) * Math.cos(angle);
  const east = -Math.cos(declination) * Math.sin(angle);
  const north =
    Math.cos(latitude) * Math.sin(declination) - Math.sin(latitude) * meridian;
  const up =
    Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * meridian;
  return { direction: [east, up, -north], altitude: Math.asin(up) / DEG };
}
