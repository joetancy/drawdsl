/** Export precision avoids visible drift from normalized port rounding. */
export const ROUTED_GEOMETRY_PRECISION = Object.freeze({ coordinateDigits: 8, attachmentDigits: 12 });
export type GeometryPrecision = Readonly<{ coordinateDigits: number; attachmentDigits: number }>;
