/**
 * Everything about the picture that a shot can change. Lengths are metres; the render stack turns
 * them into frame units. The tour animates this object, free flight derives it from surroundings.
 */
export interface Look {
  /** distance to the plane of focus, metres */
  focus: number;
  /** lens aperture as a fraction of traveller size; 0 = pinhole, 0.02 = macro lens */
  aperture: number;
  exposure: number;
  bloom: number;
  /** strength of light shafts and haze, 0..1 */
  haze: number;
  vignette: number;
  grain: number;
  aberration: number;
  saturation: number;
  contrast: number;
  /** 0..1 radial smear used by the shrink dive */
  warp: number;
  /** multiplies the studio environment light */
  environment: number;
}

export const DEFAULT_LOOK: Readonly<Look> = {
  focus: 0.5, aperture: 0.006, exposure: 1, bloom: 0.35, haze: 0.3, vignette: 0.28, grain: 0.025,
  aberration: 0.0, saturation: 1.05, contrast: 1.06, warp: 0, environment: 1,
};
