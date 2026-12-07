# Nautilus Rheostat — G0635

Adventure · Easy · Team T174

Players operate a chamber-ballast rheostat rig across abyssal trench vents,
varying coil resistance across each unit until the hull seals.

## Play

Open `index.html` in a browser, or serve the folder statically:

```
python -m http.server 8000
```

Controls: drag the **Ballast fill** and **Coil resistance** sliders, or use
`←` `→` (ballast) and `↑` `↓` (coil). Hold `Shift` for a 5% step.

## Rules

- Each of the three units has its own **seal window** for ballast and coil
  resistance; both are drawn as a gold band on the slider track.
- Hold both dials inside their window to fill the **seal progress** bar.
- Hull pressure climbs the whole time — faster when either dial is outside the
  window. Reaching 100% is a hull breach.
- Sealing a unit drops pressure by 30% and sends the rig deeper, where currents
  drift the dials harder and the windows narrow.
- Seal all three units to finish the dive.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | HUD, canvas stage, slider console |
| `styles.css` | Console layout, banded slider tracks |
| `game.js` | Pressure model, drift, seal logic, canvas scene |

## Implementation notes

- Slider tracks are gradient-painted from the current target band, so the
  window always reads in the same place as the thumb.
- Dial drift pauses for one second after any input so keyboard nudges stay
  responsive.
