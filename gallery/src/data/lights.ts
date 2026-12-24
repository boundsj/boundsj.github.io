/**
 * The light behind the machine. It rims the enclosure from outside and streams through the 2625
 * holes into the fins, so the studio stage, the shadow map and the volumetric pass must agree on it.
 */
export const REAR_LIGHT = {
  /** direction the light travels, world axes (+Z is towards the front of the machine) */
  dir: [-0.12, -0.34, 0.93] as [number, number, number],
  color: '#dbe7ff',
};

/** Where the guided tour enters: hole 15 rows down, 14 columns left of centre. World millimetres. */
export const ENTRY_HOLE: [number, number, number] = [-26.6, 66.27, -98.5];
