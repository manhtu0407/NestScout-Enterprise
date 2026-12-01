# Liquid Glass controls

Read this when building or reviewing glass buttons, glass menus, sheets or bars.

The values come from Glisse, a third-party web re-creation of iOS 26 Liquid Glass
(see [source evidence](source-evidence.md)). It is not Apple documentation. Treat
its numbers as measured starting points, compare them by eye on the target surface,
and prefer the system material whenever the platform provides it.

Springs below use stiffness and damping with mass 1. The damping ratio is
`damping / (2 * sqrt(stiffness))` and the response is `2 * pi / sqrt(stiffness)`.

## Pressing glass

Glass lifts toward the finger. It does not shrink.

| Phase | Stiffness / damping | Damping ratio | Response |
| --- | --- | --- | --- |
| Touch down | 515 / 27.3 | about 0.60 | about 0.28 s |
| Release | 250 / 17 | about 0.54 | about 0.40 s |

- This is an exception to the default in section 4: a released glass control
  bounces past rest even after a plain tap. Keep it to glass controls. Rows,
  cards and ordinary buttons keep their quieter press.
- Glisse grows the longer side by about 15 pt on touch and 6 px with a mouse.
  NestScout starts at 7 pt and caps the scale at 1.12, because 15 pt on a 44 pt
  button is a scale near 1.34. These two numbers are a project choice.
- While held, a drag stretches the glass along its way, squashes it across and
  pulls it a few points after the finger, with rising resistance.
- Light appears where the finger is, not evenly over the control.
- With Reduce Motion, drop growth, pull, stretch and bounce. Keep the light.
- Native Liquid Glass marked interactive already answers touch. Do not stack a
  drawn light on it, and check on a device before adding any scale on top.

## Menus

- A menu grows out of the control that opened it: anchor the transform origin at
  that corner and start small (NestScout uses 0.5).
- Use an almost critically damped spring: stiffness 600, damping 46, ratio about
  0.94. The press bounce does not carry over to menus.
- With Reduce Motion, cross-fade at full size.

## Sheets

- A resting sheet floats about 8 pt in from the phone edges with every corner
  rounded, about 36 pt, and a 36 by 5 pt grabber.
- Dragging down follows the finger one to one. Dragging up resists. Decide from
  the release velocity and the projected landing point, and keep the sheet when
  the velocity has reversed.
- Unsaved or in-progress work still blocks dismissal. A gesture never bypasses
  the confirmation that the close button would show.

## Material

- Glass needs something behind it. Over a flat white page it reads as an outline,
  so give it an edge line and do not judge the material on a blank screen.
- Do not wrap a glass control in another glass surface. Group controls on one
  piece of glass instead.
- Regular glass frosts and carries body text. Clear glass lets the backdrop
  through and is only for short, bold content over pictures or video.
- Under increased contrast or reduced transparency, switch to a solid surface;
  increased contrast also needs a visible border.
- Where content scrolls under a bar, soften and fade it there. A browser can mask
  a backdrop blur. A native screen without a blur view keeps the fade alone.

## Limits

Refraction, colour dispersion and lens effects depend on browser rendering and are
not part of this guidance. Read the project implementation for current values.
