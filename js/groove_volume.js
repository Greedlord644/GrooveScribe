// Saved-groove overrides are independent of the global mixer and remain keyed
// to the actual song, just like the normal global music preference.
import { clampVolume } from './backing_audio.js?v=17';

export function normalizeGrooveVolume(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const musicVolumes = Object.create(null);
  for (const [id, value] of Object.entries(raw.musicVolumes || {})) {
    if (Number.isFinite(value)) musicVolumes[id] = clampVolume('music', value);
  }
  return {
    drums: Number.isFinite(raw.drums) ? clampVolume('drums', raw.drums) : 1,
    click: Number.isFinite(raw.click) ? clampVolume('click', raw.click) : 1,
    musicVolumes,
  };
}

export function effectiveGrooveVolumes(settings, override) {
  const local = normalizeGrooveVolume(override);
  return {...settings.volumes,
    drums: local?.drums ?? settings.volumes.drums,
    click: local?.click ?? settings.volumes.click,
    music: local?.musicVolumes[settings.track] ?? settings.musicVolumes[settings.track] ?? 1,
  };
}

export function createGrooveVolume(settings) {
  const levels = effectiveGrooveVolumes(settings, null);
  return normalizeGrooveVolume({drums: levels.drums, click: levels.click,
    musicVolumes: settings.track ? {[settings.track]: levels.music} : {}});
}

export function changeGrooveVolume(override, channel, value, track) {
  const next = normalizeGrooveVolume(override);
  if (!next) return null;
  if (channel === 'music') {
    if (track) next.musicVolumes[track] = clampVolume(channel, value);
  } else if (channel === 'drums' || channel === 'click') {
    next[channel] = clampVolume(channel, value);
  }
  return next;
}

// An edit is owned by the selected groove AND the selected backing track at
// the time it was rendered. In particular, "global" is not a fallback when a
// delayed event from an individual groove arrives after switching.
export function grooveMixerTarget(settings, item) {
  return { grooveId: item?.id ?? null,
    individual: normalizeGrooveVolume(item?.volume) !== null,
    track: settings.track || '' };
}

export function sameGrooveMixerTarget(a, b) {
  return !!a && !!b && a.grooveId === b.grooveId &&
    a.individual === b.individual && a.track === b.track;
}
