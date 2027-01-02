/*
	-------------------------------------
	MIDI.Player : 0.3
	-------------------------------------
	https://github.com/mudcube/MIDI.js
	-------------------------------------
	#jasmid
	-------------------------------------
*/

if (typeof (MIDI) === "undefined") var MIDI = {};
if (typeof (MIDI.Player) === "undefined") MIDI.Player = {};

(function() { "use strict";

var root = MIDI.Player;
root.callback = undefined; // your custom callback goes here!
root.currentTime = 0;
root.endTime = 0; 
root.restart = 0; 
root.playing = false;
root.timeWarp = 1;
root.shouldLoop = 0;

//
root.start =
root.resume = function () {
	if (root.currentTime < -1) root.currentTime = -1;
	startAudio(root.currentTime);
};

root.pause = function () {
	var tmp = root.restart;
	stopAudio();
	root.restart = tmp;
};

root.loop = function (doOrDont) {
	root.shouldLoop = doOrDont;
}

root.stop = function () {
	stopAudio();
	root.restart = 0;
	root.currentTime = 0;
};

root.addListener = function(callback) {
	onMidiEvent = callback;
};

root.removeListener = function() {
	onMidiEvent = undefined;
};

root.clearAnimation = function() {
	if (root.interval)  {
		window.clearInterval(root.interval);
	}
};

root.setAnimation = function(config) {
	var callback = (typeof(config) === "function") ? config : config.callback;
	var interval = config.interval || 30;
	var currentTime = 0;
	var tOurTime = 0;
	var tTheirTime = 0;
	//
	root.clearAnimation();
	root.interval = window.setInterval(function () {
		if (root.endTime === 0) return;
		if (root.playing) {
			currentTime = (tTheirTime === root.currentTime) ? tOurTime - (new Date).getTime() : 0;
			if (root.currentTime === 0) {
				currentTime = 0;
			} else {
				currentTime = root.currentTime - currentTime;
			}
			if (tTheirTime !== root.currentTime) {
				tOurTime = (new Date).getTime();
				tTheirTime = root.currentTime;
			}
		} else { // paused
			currentTime = root.currentTime;
		}
		var endTime = root.endTime;
		var percent = currentTime / endTime;
		var total = currentTime / 1000;
		var minutes = total / 60;
		var seconds = total - (minutes * 60);
		var t1 = minutes * 60 + seconds;
		var t2 = (endTime / 1000);
		if (t2 - t1 < -1) return;
		callback({
			now: t1,
			end: t2,
			events: noteRegistrar
		});
	}, interval);
};

// helpers

root.loadMidiFile = function() { // reads midi into javascript array of events
	root.replayer = new Replayer(MidiFile(root.currentData), root.timeWarp);
	root.data = root.replayer.getData();
	root.endTime = getLength();
};

root.loadFile = function (file, callback) {
	root.stop();
	if (file.indexOf("base64,") !== -1) {
		var data = window.atob(file.split(",")[1]);
		root.currentData = data;
		root.loadMidiFile();
		if (callback) callback(data);
		return;
	}
	///
	var fetch = new XMLHttpRequest();
	fetch.open('GET', file);
	fetch.overrideMimeType("text/plain; charset=x-user-defined");
	fetch.onreadystatechange = function () {
		if (this.readyState === 4 && this.status === 200) {
			var t = this.responseText || "";
			var ff = [];
			var mx = t.length;
			var scc = String.fromCharCode;
			for (var z = 0; z < mx; z++) {
				ff[z] = scc(t.charCodeAt(z) & 255);
			}
			var data = ff.join("");
			root.currentData = data;
			root.loadMidiFile();
			if (callback) callback(data);
		}
	};
	fetch.send();
};

// Playing the audio

// Keep the audio timeline separate from the UI callbacks. A callback can
// stop/reload the player synchronously, so every timer belongs to one session.
var session = null;
var startTime = 0;
var noteRegistrar = {};
var onMidiEvent;
var boundaryTime = null;
var LOOKAHEAD = 0.20;
var START_LEAD = 0.08;

function webAudio() {
    return MIDI.api === 'webaudio' || MIDI.lang === 'webaudio' || MIDI.lang === 'WebAudioAPI';
}
var getContext = function() {
    if (!root.ctx) root.ctx = { currentTime: 0 };
    return root.ctx;
};
function clock() {
    return webAudio() ? getContext().currentTime : performance.now() / 1000;
}
// Audio-clock progress also advances during silent measures or rests, rather
// than relying on the last dispatched note. It naturally returns to zero on
// every loop and uses the new origin after a pause or tempo change.
root.getPlaybackProgress = function () {
    var position = session && root.playing ? (clock() - session.origin) * 1000 : root.currentTime;
    return root.endTime > 0 ? Math.max(0, Math.min(1, position / root.endTime)) : 0;
};
function active(s) {
    return session === s && root.playing;
}
function clearTimer(id) {
    if (id !== null) (window.clearTimeout || window.clearInterval)(id);
}
function later(fn, at) {
    return window.setTimeout(fn, Math.max(0, (at - clock()) * 1000));
}
function rememberSource(s, source, at) {
    if (source == null) return;
    if (typeof source === 'number') {
        s.sources.add(source);
        // Fallback audio returns a timer handle, not an AudioBufferSourceNode.
        var id = later(function () {
            s.sources.delete(source);
            s.cleanupTimers.delete(id);
        }, at + .05);
        s.cleanupTimers.add(id);
    } else {
        s.sources.add(source);
        if (source.addEventListener) source.addEventListener('ended', function () {
            s.sources.delete(source);
        }, { once: true });
    }
}
function notifyBacking(s, requested, offset) {
    if (!root.onBackingBatch) return;
    try {
        root.onBackingBatch({ ctx: getContext(), when: s.origin + offset / 1000,
            requestedMs: requested, offsetMs: offset, durationMs: s.end,
            bpm: root.BPM, fromCache: s.fromCache || requested !== s.requested });
    } catch (error) { console.warn("Backing track synchronization", error); }
}
function scheduleBatch(s) {
    if (!active(s)) return;
    s.batchTimer = null;
    var index = s.scheduled;
    if (index >= s.events.length) return;
    var first = index === 0;
    var offset = first ? s.offset : s.events[index - 1].time;
    // In the rare case of a stall longer than the lookahead, move the remaining
    // timeline forward together, rather than firing a burst of overdue clicks.
    var firstAt = s.origin + s.events[index].time / 1000;
    if (firstAt < clock() - .015) s.origin += clock() + .005 - firstAt;
    var messages = 0;
    var lastTime = -1;
    while (index < s.events.length) {
        var item = s.events[index];
        if (messages >= 100 && item.time !== lastTime) break;
        var at = s.origin + item.time / 1000;
        var delay = webAudio() ? at : Math.max(0, at - clock());
        var e = item.event;
        if (e && !MIDI.channels[e.channel].mute) {
            var source;
            if (e.subtype === 'noteOn') {
                source = MIDI.noteOn(e.channel, e.noteNumber, e.velocity, delay, webAudio());
                messages++;
            } else {
                source = MIDI.noteOff(e.channel, e.noteNumber, delay, webAudio());
            }
            rememberSource(s, source, at);
        }
        lastTime = item.time;
        index++;
    }
    s.scheduled = index;
    // Schedule subsequent chunks before the previous audio runs out. The
    // absolute clock origin, not setTimeout's delivery time, anchors each chunk.
    if (index < s.events.length) {
        s.batchTimer = later(function () { scheduleBatch(s); },
            s.origin + lastTime / 1000 - LOOKAHEAD);
    }
    // Backing-track preparation may be expensive. Queue percussion first so
    // copying/processing an audio file cannot push its first hits into the past.
    notifyBacking(s, first ? s.requested : offset + .001, offset);
}
function dispatch(s) {
    if (!active(s)) return;
    s.trackingTimer = null;
    // Delivery order is driven by the MIDI list, not by the ordering of timers.
    while (s.cursor < s.events.length) {
        var item = s.events[s.cursor];
        var at = s.origin + item.time / 1000;
        if (at > clock() + .0005) {
            s.trackingTimer = later(function () { dispatch(s); }, at);
            return;
        }
        if (s.cursor >= s.scheduled) {
            if (s.batchTimer !== null) clearTimer(s.batchTimer);
            scheduleBatch(s);
            if (!active(s)) return;
            continue;
        }
        s.cursor++;
        var isEnd = s.cursor === s.events.length;
        var e = item.event;
        var noteOn = e && e.subtype === 'noteOn';
        // Emit exactly one end-of-cycle notification, even with simultaneous
        // events, muted channels, or a terminal MIDI meta event.
        var now = isEnd ? s.end : Math.min(item.time, s.end - .000001);
        root.currentTime = now;
        if (e && !MIDI.channels[e.channel].mute || isEnd) {
            var note = e ? e.noteNumber - (root.MIDIOffset || 0) : 60;
            var data = { channel: e ? e.channel : 9, note: note, now: now,
                end: s.end, message: noteOn ? 144 : 128, velocity: e && e.velocity };
            if (noteOn) noteRegistrar[note] = data;
            else delete noteRegistrar[note];
            if (isEnd) boundaryTime = s.origin + s.end / 1000;
            try {
                if (onMidiEvent) onMidiEvent(data);
            } finally {
                if (isEnd) boundaryTime = null;
            }
        }
        // A count-in transition, groove edit, or tempo change may have replaced
        // the entire session inside the above callback. Do not touch it.
        if (!active(s)) return;
        if (isEnd) {
            if (root.shouldLoop) {
                var nextAt = s.origin + s.end / 1000;
                startAudio(0, true, nextAt);
            } else {
                root.playing = false;
            }
            return;
        }
    }
}

var getLength = function() {
	var data =  root.data;
	var length = data.length;
	var totalTime = 0.5;
	for (var n = 0; n < length; n++) {
		totalTime += data[n][1];
	}
	return totalTime;
};

var startAudio = function (currentTime, fromCache, nextAt) {
    if (!root.replayer) return;
    if (typeof currentTime === 'undefined') currentTime = root.restart;
    if (!fromCache) {
        if (session) stopAudio();
        root.data = root.replayer.getData();
        root.endTime = getLength();
    }
    // Carry sounding sample tails across ordinary repeats; a stop/reload
    // cancels them and all not-yet-played samples.
    var previous = fromCache ? session : null;
    var requested = Math.max(0, currentTime);
    var events = [], offset = 0, time = .5;
    for (var n = 0; n < root.data.length; n++) {
        time += root.data[n][1];
        if (time < requested) { offset = time; continue; }
        var e = root.data[n][0].event;
        if (e.type === 'channel' && (e.subtype === 'noteOn' || e.subtype === 'noteOff')) {
            events.push({ time: time, event: e });
        }
    }
    if (!events.length || events[events.length - 1].time !== root.endTime) {
        events.push({ time: root.endTime, event: null });
    }
    var now = clock();
    // Fresh Play has a short buffer; normal wraps and count-in transitions
    // reuse the musical boundary rather than adding that buffer every loop.
    var target = typeof nextAt === 'number' ? nextAt : boundaryTime;
    var startAt = target === null ? now + START_LEAD : Math.max(now, target);
    root.playing = true;
    root.currentTime = requested;
    startTime = now;
    var s = session = { events: events, requested: requested, offset: offset,
        fromCache: !!fromCache, origin: startAt - offset / 1000, end: root.endTime,
        scheduled: 0, cursor: 0, batchTimer: null, trackingTimer: null,
        sources: previous ? previous.sources : new Set(),
        cleanupTimers: previous ? previous.cleanupTimers : new Set() };
    scheduleBatch(s);
    if (active(s)) dispatch(s);
};

var stopAudio = function () {
    var s = session;
    session = null;
    root.playing = false;
    noteRegistrar = {};
    if (!s) return;
    root.restart += (clock() - startTime) * 1000;
    clearTimer(s.batchTimer);
    clearTimer(s.trackingTimer);
    s.cleanupTimers.forEach(clearTimer);
    s.cleanupTimers.clear();
    s.sources.forEach(function (source) {
        if (typeof source === 'number') clearTimer(source);
        else {
            // Disconnect even if already started, to avoid a tail or a queued
            // click from the old session sounding over the new one.
            try { if (source.stop) source.stop(); } catch (e) {}
            try { source.disconnect(); } catch (e) {}
        }
    });
    s.sources.clear();
};

})();
