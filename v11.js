(function () {
  var React = vendetta.metro.common.React;
  var RN = vendetta.metro.common.ReactNative;
  var storage = vendetta.plugin.storage;
  var h = React.createElement;
  var WINDOW = 1500; // how long a change can explain a sound, in ms

  // [key, label, muted by default, key used in version 1]
  var GROUPS = [
    ["You", [
      ["self_mute", "You mute", true, "mute"],
      ["self_unmute", "You unmute", true, "mute"],
      ["self_deafen", "You deafen", true, "deafen"],
      ["self_undeafen", "You undeafen", true, "deafen"],
      ["self_join", "You join a channel", true, "join"],
      ["self_leave", "You leave / call drops", false, "disconnect"],
      ["self_moved", "You get moved to another channel", false, "moved"],
      ["self_camera_on", "Your camera turns on", false, "camera"],
      ["self_camera_off", "Your camera turns off", false, "camera"],
      ["self_ptt_on", "Push to talk pressed", false, "ptt"],
      ["self_ptt_off", "Push to talk released", false, "ptt"],
      ["self_calling", "Ringing when you call someone", false, "calling"],
      ["self_invited", "Invited to speak on a stage", false, "disconnect"]
    ]],
    ["Other people", [
      ["other_join", "Someone joins", true, "join"],
      ["other_leave", "Someone leaves", true, "leave"]
    ]],
    ["Your stream", [
      ["self_stream_start", "You start streaming", false, "stream"],
      ["self_stream_end", "You stop streaming", false, "stream"],
      ["self_viewer_join", "Someone starts watching you", false, "viewers"],
      ["self_viewer_leave", "Someone stops watching you", false, "viewers"]
    ]],
    ["Other people's streams", [
      ["other_stream_start", "Someone starts streaming", false, "stream"],
      ["other_stream_end", "Someone stops streaming", false, "stream"],
      ["other_viewer_join", "Viewer joins a stream you watch", false, "viewers"],
      ["other_viewer_leave", "Viewer leaves a stream you watch", false, "viewers"]
    ]],
    ["Activities", [
      ["self_activity_start", "You open an activity", false, "activity"],
      ["self_activity_join", "You join someone's activity", false, "activity"],
      ["self_activity_end", "Your activity closes", false, "activity"],
      ["other_activity_start", "Someone opens an activity", false, "activity"],
      ["other_activity_join", "Someone joins your activity", false, "activity"],
      ["other_activity_leave", "Someone leaves your activity", false, "activity"]
    ]]
  ];

  // Sounds that only ever mean one thing.
  var FIXED = {
    mute: "self_mute",
    unmute: "self_unmute",
    deafen: "self_deafen",
    undeafen: "self_undeafen",
    disconnect: "self_leave",
    user_moved: "self_moved",
    camera_on: "self_camera_on",
    camera_off: "self_camera_off",
    ptt_start: "self_ptt_on",
    ptt_stop: "self_ptt_off",
    call_calling: "self_calling",
    reconnect: "self_invited",
    user_leave: "other_leave",
    activity_end: "self_activity_end",
    activity_user_left: "other_activity_leave",
    activity_user_leave: "other_activity_leave"
  };

  // Sounds Discord shares between you and others: [kind of change, your key, their key].
  var SHARED = {
    user_join: ["join", "self_join", "other_join"],
    stream_started: ["stream_start", "self_stream_start", "other_stream_start"],
    stream_ended: ["stream_end", "self_stream_end", "other_stream_end"],
    activity_launch: ["activity_start", "self_activity_start", "other_activity_start"],
    activity_user_join: ["activity_join", "self_activity_join", "other_activity_join"]
  };

  var SOUND_OF = {
    self_viewer_join: "stream_user_joined", other_viewer_join: "stream_user_joined",
    self_viewer_leave: "stream_user_left", other_viewer_leave: "stream_user_left"
  };
  Object.keys(FIXED).forEach(function (sound) { if (!SOUND_OF[FIXED[sound]]) SOUND_OF[FIXED[sound]] = sound; });
  Object.keys(SHARED).forEach(function (sound) { SOUND_OF[SHARED[sound][1]] = SOUND_OF[SHARED[sound][2]] = sound; });

  var rows = [];
  var byKey = {};
  GROUPS.forEach(function (group) {
    group[1].forEach(function (row) { rows.push(row); byKey[row[0]] = row; });
  });

  // Volume of one sound, 0 (muted) to 100 (Discord's normal volume).
  function level(row) {
    var saved = storage["vol_" + row[0]];
    if (typeof saved === "number") return saved;
    var muted = typeof storage[row[3]] === "boolean" ? storage[row[3]] : row[2]; // version 1 switch
    return muted ? 0 : 100;
  }

  function option(key, fallback) {
    return typeof storage[key] === "boolean" ? storage[key] : fallback;
  }

  // ---- Who caused the sound? ------------------------------------------------

  var stores = {};
  var before = null;
  var joining = null;
  var changes = {}; // kind -> { time, self, other }

  function ask(store, method, arg) {
    try {
      var s = stores[store];
      return s && typeof s[method] === "function" ? s[method](arg) : undefined;
    } catch (e) {
      return undefined;
    }
  }

  function owners(streams) {
    var out = {};
    (streams || []).forEach(function (s) { if (s && s.ownerId) out[s.ownerId] = true; });
    return out;
  }

  function look() {
    var me = ask("AuthenticationStore", "getId");
    var channel = ask("SelectedChannelStore", "getVoiceChannelId") || null;
    var location = ask("EmbeddedActivitiesStore", "getConnectedActivityLocation");
    var activities = {};

    [channel, ask("SelectedChannelStore", "getChannelId"), location && location.channel_id].forEach(function (id) {
      if (!id) return;
      Array.from(ask("EmbeddedActivitiesStore", "getEmbeddedActivitiesForChannel", id) || []).forEach(function (a) {
        var users = {};
        Array.from((a && a.userIds) || []).forEach(function (u) { users[u] = true; });
        activities[id + ":" + a.applicationId + ":" + a.launchId] = users;
      });
    });

    return {
      me: me,
      channel: channel,
      textChannel: ask("SelectedChannelStore", "getChannelId"),
      rtcState: ask("RTCConnectionStore", "getState"),
      streams: channel ? owners(ask("ApplicationStreamingStore", "getAllApplicationStreamsForChannel", channel)) : {},
      watching: owners(ask("ApplicationStreamingStore", "getAllActiveStreams")),
      activities: activities,
      inActivity: !!location || !!ask("FramesStore", "getMainFrame")
    };
  }

  function record(kind, mine) {
    var now = Date.now();
    var c = changes[kind];
    if (!c || c.time !== now) c = changes[kind] = { time: now, self: false, other: false };
    c[mine ? "self" : "other"] = true;
  }

  function added(kind, from, to, me) {
    Object.keys(to).forEach(function (id) {
      if (!from[id]) record(kind, id === me);
    });
  }

  function track() {
    var a = before;
    var b = before = look();
    if (!a) return;

    // Your own join sound can come at the start or the end of connecting, so
    // remember that you are joining until that sound has been asked for.
    if (b.channel && !a.channel) holdLine();
    else if (!b.channel && a.channel) releaseLine();

    if (!b.channel) joining = null;
    else if (a.channel !== b.channel || (a.rtcState === "DISCONNECTED" && b.rtcState !== "DISCONNECTED") ||
      (a.rtcState === "RTC_CONNECTED" && b.rtcState !== "RTC_CONNECTED")) joining = { until: 0 };
    if (joining && !joining.until && b.rtcState === "RTC_CONNECTED" && a.rtcState !== "RTC_CONNECTED") joining.until = Date.now() + 3000;

    if (a.channel && a.channel === b.channel) {
      added("stream_start", a.streams, b.streams, b.me);
      added("stream_end", b.streams, a.streams, b.me);
      added("stream_end", b.watching, a.watching, b.me);
    }

    if (!a.inActivity && b.inActivity) record("activity_start", true);
    if (a.channel === b.channel && a.textChannel === b.textChannel) {
      Object.keys(b.activities).forEach(function (key) {
        var users = b.activities[key];
        if (a.activities[key]) added("activity_join", a.activities[key], users, b.me);
        else record("activity_start", !!users[b.me]);
      });
    }
  }

  function safeTrack() {
    try { track(); } catch (e) { before = null; }
  }

  function keysFor(sound) {
    if (FIXED[sound]) return [FIXED[sound]];

    if (sound === "stream_user_joined" || sound === "stream_user_left") {
      var me = ask("AuthenticationStore", "getId");
      var active = ask("ApplicationStreamingStore", "getAllActiveStreams") || [];
      var stream = active.length === 1 ? active[0] : ask("ApplicationStreamingStore", "getCurrentUserActiveStream");
      var side = stream && stream.ownerId === me ? "self" : "other";
      return [side + (sound === "stream_user_joined" ? "_viewer_join" : "_viewer_leave")];
    }

    var shared = SHARED[sound];
    if (!shared) return [];
    safeTrack();
    if (sound === "user_join") {
      var mine = joining && (!joining.until || Date.now() <= joining.until);
      joining = null;
      return [mine ? shared[1] : shared[2]];
    }
    var change = changes[shared[0]];
    delete changes[shared[0]];
    if (change && Date.now() - change.time <= WINDOW) {
      var keys = [];
      if (change.self) keys.push(shared[1]);
      if (change.other) keys.push(shared[2]);
      return keys;
    }
    return [shared[1], shared[2]];
  }

  function volumeFor(sound) {
    var keys = keysFor(sound);
    if (!keys.length) return null;
    // If it could be either, use the louder one so nothing goes missing.
    var row = keys.map(function (key) { return byKey[key]; }).reduce(function (a, b) { return level(b) > level(a) ? b : a; });
    return { level: level(row), label: row[1] };
  }

  // ---- Volume ---------------------------------------------------------------

  var next = null;             // volume for the sound Discord is about to play
  var normal = new WeakMap();  // Discord's own volume for each sound object
  var volumeWorks = false;
  var soundUtils = null;

  function say(text) {
    if (option("test_mode", false)) vendetta.ui.toasts.showToast(text);
  }

  // Some Discord versions cannot load some of their own sounds. When that happens, play
  // the same sound from Discord's website, where the PC version gets it.
  var ORIGINALS = {
    mute: "2d3b4ba32c34c862.mp3",
    unmute: "e74c4a06134a20e4.mp3",
    deafen: "529ff198eac567af.mp3",
    undeafen: "b150f03c89944403.mp3",
    disconnect: "dd0911025fe00b2e.mp3",
    reconnect: "7dfc49b36dea3a6c.mp3",
    user_moved: "4003230e4086b680.mp3",
    user_join: "b135ff6c8e091b43.mp3",
    user_leave: "7b9a183742515fc2.mp3",
    camera_on: "855607d0932ea396.mp3",
    camera_off: "b1dd204729fe78b4.mp3",
    ptt_start: "f5c8ec31889c5317.mp3",
    ptt_stop: "34b5969be3a063ba.mp3",
    stream_started: "abe52a3c92953edb.mp3",
    stream_ended: "cbff07b5a83e0321.mp3",
    stream_user_joined: "3d2af2764581bb2e.mp3",
    stream_user_left: "24ae9dc0184bd570.mp3",
    activity_launch: "a71f183dc4de32a3.mp3",
    activity_end: "878f7e7f2b3bf972.mp3",
    activity_user_join: "31d2551c00b7c91e.mp3",
    activity_user_left: "9f34f40112215f5e.mp3"
  };
  var CHIME = "https://raw.githubusercontent.com/toniarima/mute-sound/main/join.mp3";

  function backupsFor(sound) {
    var list = ORIGINALS[sound] ? ["https://discord.com/assets/" + ORIGINALS[sound]] : [];
    return sound === "user_join" ? list.concat(CHIME, "stream_user_joined") : list;
  }

  var ready = {}; // sound -> replacement that is loaded and waiting
  var broken = {};

  function loadBackup(sound) {
    var list = backupsFor(sound);
    function tryNext() {
      var source = list.shift();
      if (!source) return Promise.resolve(null);
      var s = soundUtils.createSound(source, sound, 0.4);
      return s.ensureSound().then(function (loaded) { return loaded ? s : tryNext(); }, tryNext);
    }
    ready[sound] = tryNext();
    return ready[sound];
  }

  function playBackup(sound, volume, label) {
    var waiting = ready[sound] || loadBackup(sound);
    delete ready[sound];
    waiting.then(function (s) {
      if (!s) return say(label + ": the replacement sound could not load either");
      s.volume = volume;
      s.play();
      say(label + ": played " + (s.name.indexOf("discord.com") > 0 ? "Discord's original from the web" : "the replacement sound"));
      setTimeout(function () { try { s.stop(); } catch (e) {} }, 4000);
      loadBackup(sound); // have the next one ready
    }).catch(function (e) { say(label + ": error " + e); });
  }

  function findBroken() {
    if (!soundUtils) return;
    ["user_join"].forEach(function (sound) {
      var s = soundUtils.createSound(sound, sound, 0);
      if (typeof s.ensureSound !== "function") return;
      s.ensureSound().then(function (loaded) {
        if (loaded) return s.stop();
        broken[sound] = true;
        loadBackup(sound);
      }).catch(function () {});
    });
  }

  function setupVolume(unpatches) {
    soundUtils = vendetta.metro.findByProps("playSound", "createSound");
    var mod = vendetta.metro.findByProps("MobileAudioSound");
    var proto = mod && mod.MobileAudioSound && mod.MobileAudioSound.prototype;
    if (!proto && soundUtils) {
      // Making a sound object loads nothing until it is played.
      proto = Object.getPrototypeOf(soundUtils.createSound("mute", "mute", 0));
    }
    if (!proto || typeof proto.play !== "function") return;

    ["play", "loop", "playWithListener"].forEach(function (name) {
      if (typeof proto[name] !== "function") return;
      unpatches.push(vendetta.patcher.instead(name, proto, function (args, orig) {
        var self = this;
        var wanted = next;
        next = null;
        if (!wanted || Date.now() - wanted.time > 100 || String(self.name).slice(-wanted.sound.length) !== wanted.sound) {
          return orig.apply(self, args);
        }
        if (!normal.has(self)) normal.set(self, self.volume);
        // Squared, because ears hear 50% amplitude as much louder than half.
        self.volume = normal.get(self) * Math.pow(wanted.level / 100, 2);
        if (name === "play" && broken[wanted.sound]) {
          return playBackup(wanted.sound, self.volume, wanted.label || wanted.sound);
        }
        var result = orig.apply(self, args);
        if (name === "play") checkLoaded(self, wanted);
        else say(wanted.sound + ": " + wanted.level + "%");
        return result;
      }));
    });
    volumeWorks = true;
    findBroken();
    if (option("music_fix", true)) spare = loadSilence();
  }

  // Seasonal sound packs can point at files that do not load. Use the normal sound then.
  function checkLoaded(sound, wanted) {
    if (typeof sound.ensureSound !== "function") return;
    var label = wanted.label || wanted.sound;
    sound.ensureSound().then(function (loaded) {
      if (loaded) return say(label + ": played at " + wanted.level + "% (" + sound.name + ")");
      if (ORIGINALS[wanted.sound] && soundUtils) {
        broken[wanted.sound] = true;
        return playBackup(wanted.sound, sound.volume, label);
      }
      if (sound.name === wanted.sound || !soundUtils) return say(label + ": could not load " + sound.name);
      say(label + ": " + sound.name + " failed, using the normal sound");
      soundUtils.createSound(wanted.sound, wanted.sound, sound.volume).play();
    }).catch(function (e) { say(label + ": error " + e); });
  }

  function preview(row) {
    if (row[0] === "self_calling" || !level(row)) return;
    if (!volumeWorks || !soundUtils) return say("Preview is not available in this Discord version");
    var sound = SOUND_OF[row[0]];
    if (!sound) return;
    next = { sound: sound, level: level(row), time: Date.now(), label: row[1] };
    try {
      if (!soundUtils.playSound(sound, 0.4)) say("Discord blocked the sound. Is Streamer Mode on?");
    } catch (e) { say("Preview error: " + e); }
    next = null;
  }

  // ---- Voice quality ----------------------------------------------------------

  var audio = null;
  var setCallMode = null; // the original function
  var status = { caps: false, callMode: false };

  function engine() {
    return ask("MediaEngineStore", "getMediaEngine");
  }

  function liftCaps() {
    var e = engine();
    if (!e || !status.caps || !option("full_quality", true)) return;
    try { e.setVoiceSampleRateCap(0); e.setVoiceChannelCountCap(0); } catch (err) {}
  }

  function applyCallMode() {
    if (!setCallMode || !ask("SelectedChannelStore", "getVoiceChannelId")) return;
    try {
      var result = setCallMode.call(audio, !option("no_call_mode", false));
      if (result && result.catch) result.catch(function () {});
    } catch (e) {}
  }

  function setupAudio(unpatches) {
    var e = engine();
    if (e && typeof e.setVoiceSampleRateCap === "function" && typeof e.setVoiceChannelCountCap === "function") {
      ["setVoiceSampleRateCap", "setVoiceChannelCountCap"].forEach(function (name) {
        unpatches.push(vendetta.patcher.before(name, e, function (args) {
          if (option("full_quality", true)) args[0] = 0; // 0 = no limit
        }));
      });
      status.caps = true;
      liftCaps();
    }

    try { audio = RN.TurboModuleRegistry.get("NativeAudioManagerModule"); } catch (err) {}
    if (!audio) audio = RN.NativeModules && RN.NativeModules.NativeAudioManagerModule;
    if (!audio || typeof audio.setCommunicationModeOn !== "function") return;

    var original = audio.setCommunicationModeOn;
    unpatches.push(vendetta.patcher.instead("setCommunicationModeOn", audio, function (args, orig) {
      if (args[0] && option("no_call_mode", false)) { say("Call mode blocked"); return Promise.resolve(); }
      return orig.apply(audio, args);
    }));
    if (audio.setCommunicationModeOn === original) return; // the patch did not stick
    setCallMode = original;
    status.callMode = true;

    if (typeof audio.setActiveAudioDevice === "function") {
      unpatches.push(vendetta.patcher.instead("setActiveAudioDevice", audio, function (args, orig) {
        // Choosing a call device would pull the phone back into call audio.
        if (option("no_call_mode", false)) return Promise.resolve(true);
        return orig.apply(audio, args);
      }));
    }
    if (option("no_call_mode", false)) applyCallMode();
  }

  // ---- Better music ---------------------------------------------------------------
  // Many phones have a single "phone call" output that only one player can hold, and it
  // sounds bad for music. Holding it with a silent sound, before Discord's voice starts,
  // should push Discord onto the normal output. Same effect as joining with a second Discord.

  var SILENCE = [
    "https://raw.githubusercontent.com/toniarima/mute-sound/main/silence.mp3",
    "https://cdn.jsdelivr.net/gh/toniarima/mute-sound@main/silence.mp3"
  ];
  var spare = null;   // promise of a loaded silent sound
  var holding = null; // promise of the one playing now

  function loadSilence() {
    if (!soundUtils) return Promise.resolve(null);
    var list = SILENCE.slice();
    function tryNext() {
      var source = list.shift();
      if (!source) return Promise.resolve(null);
      var s = soundUtils.createSound(source, "user_join", 1); // "user_join" marks it as call audio
      return s.ensureSound().then(function (loaded) { return loaded ? s : tryNext(); }, tryNext);
    }
    return tryNext();
  }

  function holdLine() {
    if (holding || !option("music_fix", true)) return;
    var mine = holding = spare || loadSilence();
    spare = null;
    mine.then(function (s) {
      if (holding !== mine) { if (s) s.stop(); return; } // already left
      if (!s) { holding = null; return say("Better music: could not load the silent sound"); }
      s.loop();
      say("Better music: holding the call line");
    }).catch(function (e) { holding = null; say("Better music error: " + e); });
  }

  function releaseLine() {
    var old = holding;
    holding = null;
    if (old) old.then(function (s) { if (s) s.stop(); }).catch(function () {});
    if (old && volumeWorks && option("music_fix", true)) spare = loadSilence();
  }

  // ---- Mic processing -----------------------------------------------------------
  // Discord's own menu for this can be broken, so talk to the settings directly.

  function micActions() {
    return vendetta.metro.findByProps("setNoiseSuppression", "setNoiseCancellation", "setEchoCancellation");
  }

  var MIC = [
    ["Krisp noise cancellation", "getNoiseCancellation", function (a, on) {
      var standard = ask("MediaEngineStore", "getNoiseSuppression");
      a.setNoiseCancellation(on); // Discord flips standard suppression along with this
      a.setNoiseSuppression(on ? false : !!standard);
    }],
    ["Standard noise suppression", "getNoiseSuppression", function (a, on) {
      if (on && ask("MediaEngineStore", "getNoiseCancellation")) a.setNoiseCancellation(false);
      a.setNoiseSuppression(on);
    }],
    ["Echo cancellation", "getEchoCancellation", function (a, on) { a.setEchoCancellation(on); }],
    ["Automatic gain control", "getAutomaticGainControl", function (a, on) { a.setAutomaticGainControl(on); }]
  ];

  // When Krisp cannot load, Discord forces standard noise suppression on and ignores the
  // setting. Remember the real choice and apply it where the audio engine is configured.
  function suppressionOff() { return storage.noise_suppression === false; }

  function voiceEngine() {
    var m = vendetta.metro.findByProps("getVoiceEngine", "supportsFeature");
    try { return m ? m.getVoiceEngine() : null; } catch (e) { return null; }
  }

  function krispWorks() { return ask("MediaEngineStore", "isNoiseCancellationSupported") !== false; }

  function setupSuppression(unpatches) {
    var actions = micActions();
    var native = voiceEngine();
    var store = stores.MediaEngineStore;
    if (!actions || !native || typeof native.setTransportOptions !== "function" || !store) return;

    unpatches.push(vendetta.patcher.before("setTransportOptions", native, function (args) {
      if (suppressionOff() && args[0] && args[0].noiseSuppression) {
        args[0] = Object.assign({}, args[0], { noiseSuppression: false });
      }
    }));
    unpatches.push(vendetta.patcher.after("getNoiseSuppression", store, function (args, result) {
      return suppressionOff() ? false : result;
    }));
    // Used by Discord's own menu as well as this page.
    unpatches.push(vendetta.patcher.before("setNoiseSuppression", actions, function (args) {
      storage.noise_suppression = !!args[0];
    }));
    unpatches.push(vendetta.patcher.after("setNoiseSuppression", actions, function (args) {
      try { native.setTransportOptions({ noiseSuppression: !!args[0] }); } catch (e) {}
    }));
    if (suppressionOff()) native.setTransportOptions({ noiseSuppression: false });
  }

  // Mic volume, 0 to 100 like the PC slider. Same curve Discord uses for its own sliders.
  function micVolume() {
    var v = ask("MediaEngineStore", "getInputVolume");
    if (typeof v !== "number") return 100;
    return Math.min(100, Math.round(Math.pow(Math.max(0, v) / 100, 1 / 2.8) * 100));
  }

  function setMicVolume(percent) {
    var value = percent >= 100 ? 100 : Math.pow(percent / 100, 2.8) * 100;
    var a = vendetta.metro.findByProps("setInputVolume", "setNoiseSuppression");
    if (a) a.setInputVolume(value);
    else vendetta.metro.common.FluxDispatcher.dispatch({ type: "AUDIO_SET_INPUT_VOLUME", volume: value });
  }

  // ---- Audio report ---------------------------------------------------------------
  // Technical audio details only. No names, IDs, channels or addresses.

  function plain(o) {
    var out = {};
    Object.keys(o || {}).forEach(function (k) {
      if (/id$|ssrc|user|address|\bip\b|port|key|token|device/i.test(k)) return;
      var v = o[k];
      if (typeof v === "number" || typeof v === "boolean") out[k] = v;
      else if (k === "codec" && v) out[k] = v.name || null;
    });
    return out;
  }

  function audioReport() {
    var e = engine();
    var native = null;
    try { native = RN.TurboModuleRegistry.get("NativeMediaEngineModule"); } catch (err) {}
    native = native || (RN.NativeModules && RN.NativeModules.NativeMediaEngineModule);
    var methods = {};
    [native, native && Object.getPrototypeOf(native)].forEach(function (o) {
      try { Object.keys(o || {}).forEach(function (k) { methods[k] = true; }); } catch (err) {}
    });
    var constants = {};
    try { constants = native.getConstants() || {}; } catch (err) {}
    var info = {};
    try { info = vendetta.debug.getDebugInfo(); } catch (err) {}
    function get(name) { try { return e[name](); } catch (err) { return null; } }

    var report = {
      plugin: 11, krisp: krispWorks(),
      discord: info.discord || null,
      android: info.os || null,
      subsystem: get("getAudioSubsystem"),
      layer: get("getAudioLayer"),
      features: constants.supportedFeatures || null,
      methods: Object.keys(methods).sort(),
      switches: { musicFix: option("music_fix", true), holding: !!holding, fullQuality: option("full_quality", true), noCallMode: option("no_call_mode", false), caps: status.caps, callMode: status.callMode },
      mic: MIC.map(function (m) { return [m[0], ask("MediaEngineStore", m[1])]; }),
      inputVolume: ask("MediaEngineStore", "getInputVolume"),
      bypass: ask("MediaEngineStore", "getBypassSystemInputProcessing"),
      attenuation: ask("MediaEngineStore", "getAttenuation"),
      sidechain: ask("MediaEngineStore", "getSidechainCompression"),
      incoming: []
    };

    var waiting = [];
    try {
      e.eachConnection(function (c) {
        waiting.push(Promise.resolve(c.getStats()).then(function (stats) {
          var rtp = stats && stats.rtp;
          var inbound = (rtp && rtp.inbound) || {};
          Object.keys(inbound).forEach(function (who) {
            [].concat(inbound[who]).forEach(function (x) {
              if (x && x.type === "audio") report.incoming.push(plain(x));
            });
          });
        }));
      });
    } catch (err) { report.statsError = String(err); }

    return Promise.all(waiting).catch(function (err) { report.statsError = String(err); }).then(function () {
      return JSON.stringify(report);
    });
  }

  function copyReport() {
    var inCall = !!ask("SelectedChannelStore", "getVoiceChannelId");
    audioReport().then(function (text) {
      vendetta.metro.common.clipboard.setString(text);
      vendetta.ui.toasts.showToast(inCall ? "Audio report copied" : "Copied, but join a call with music playing for a full report");
    }).catch(function (e) { vendetta.ui.toasts.showToast("Report failed: " + e); });
  }

  // ---- Settings page ------------------------------------------------------------

  var timers = {};

  function Settings() {
    var refresh = React.useReducer(function (n) { return n + 1; }, 0)[1];
    var ui = vendetta.metro.findByProps("TableSwitchRow", "TableRowGroup");
    // Revenge's own copy of these components has no slider, so look for it separately.
    var sliderModule = vendetta.metro.findByProps("TableSliderRow");
    var SliderRow = sliderModule && sliderModule.TableSliderRow;
    var TableRow = ui.TableRow || (vendetta.metro.findByProps("TableRow") || {}).TableRow;

    function group(title, children) {
      return h(RN.View, { key: title, style: { marginBottom: 24 } },
        h.apply(null, [ui.TableRowGroup, { title: title }].concat(children)));
    }

    function toggle(key, label, subLabel, value, onChange, disabled) {
      return h(ui.TableSwitchRow, {
        key: key,
        label: label,
        subLabel: subLabel || undefined,
        value: value,
        disabled: !!disabled,
        onValueChange: function (v) { onChange(v); refresh(); }
      });
    }

    function show(v) { return v < 1 ? "Muted" : Math.round(v) + "%"; }

    function slider(key, label, value, onSave) {
      if (!SliderRow) {
        // No slider in this Discord version: tap to step 0, 25, 50, 75, 100.
        return h(TableRow, {
          key: key, label: label, subLabel: show(value) + " - tap to change",
          onPress: function () { onSave(value >= 100 ? 0 : (Math.floor(value / 25) + 1) * 25); refresh(); }
        });
      }
      return h(SliderRow, {
        key: key,
        label: label,
        value: value,
        minValue: 0,
        maxValue: 100,
        step: 5,
        formatValue: show,
        onChange: function (v) {
          // Save once the finger stops, not on every step.
          clearTimeout(timers[key]);
          timers[key] = setTimeout(function () { onSave(Math.round(v)); refresh(); }, 300);
        }
      });
    }

    return h(RN.ScrollView, {
      style: { flex: 1 },
      contentContainerStyle: { paddingHorizontal: 16, paddingTop: 24, paddingBottom: 48 }
    },
      group("Voice quality", [
        toggle("music_fix", "Better music (experimental)",
          "Copies the two-Discord trick: holds the phone's call line with a silent sound so Discord uses the normal one. Leave and rejoin after changing it.",
          option("music_fix", true),
          function (v) { storage.music_fix = v; if (v) { if (!spare && !holding) spare = loadSilence(); } else releaseLine(); }),
        toggle("full_quality", "Remove quality limit",
          status.caps ? "Stops Discord lowering voice audio to mono / 32 kHz. Volume buttons still control call volume." : "Not available in this Discord version",
          status.caps && option("full_quality", true),
          function (v) { storage.full_quality = v; liftCaps(); }, !status.caps),
        toggle("no_call_mode", "Turn off call mode (experimental)",
          status.callMode ? "Stronger change. Volume buttons may switch to media, and Discord's speaker / headset picker stops working." : "Not available in this Discord version",
          status.callMode && option("no_call_mode", false),
          function (v) { storage.no_call_mode = v; applyCallMode(); }, !status.callMode)
      ]),
      group("Your mic", [
        slider("mic_volume", "Input volume", micVolume(), function (v) {
          try { setMicVolume(v); } catch (e) { vendetta.ui.toasts.showToast("Could not change it: " + e); }
        })
      ]),
      group("Mic processing (Discord's real settings)", MIC.map(function (m) {
        var noKrisp = m[1] === "getNoiseCancellation" && !krispWorks();
        return toggle("mic_" + m[1], m[0], noKrisp ? "Krisp could not load in this Discord install" : null, !!ask("MediaEngineStore", m[1]), function (v) {
          try { m[2](micActions(), v); } catch (e) { vendetta.ui.toasts.showToast("Could not change it: " + e); }
          setTimeout(refresh, 300);
        }, noKrisp);
      })),
      group("Sound volume", [
        slider("all", "Set everything below", Math.max.apply(null, rows.map(level)), function (v) {
          rows.forEach(function (row) { storage["vol_" + row[0]] = v; });
          preview(byKey.self_mute);
        })
      ]),
      group("Help (version 11)", [
        toggle("test_mode", "Test mode", "Shows a small message each time a sound plays, is muted or fails",
          option("test_mode", false), function (v) { storage.test_mode = v; }),
        TableRow && h(TableRow, {
          key: "report", label: "Copy audio report",
          subLabel: "Tap during a call while music is playing. Has no names or IDs.",
          onPress: copyReport
        })
      ]),
      GROUPS.map(function (entry) {
        return group(entry[0], entry[1].map(function (row) {
          return slider(row[0], row[1], level(row), function (v) {
            storage["vol_" + row[0]] = v;
            preview(row);
          });
        }));
      })
    );
  }

  // ---- Start / stop -----------------------------------------------------------------

  var WATCHED = ["SelectedChannelStore", "RTCConnectionStore", "ApplicationStreamingStore", "EmbeddedActivitiesStore", "FramesStore"];
  var undo = [];

  function stop() {
    volumeWorks = false;
    releaseLine();
    if (spare) spare.then(function (s) { if (s) s.stop(); }).catch(function () {});
    spare = null;
    undo.splice(0).reverse().forEach(function (fn) { try { fn(); } catch (e) {} });
    before = joining = null;
    changes = {};
    setCallMode = next = null;
    volumeWorks = false;
    ready = {};
    broken = {};
    status.caps = status.callMode = false;
  }

  return {
    onLoad: function () {
      var settingsStore = vendetta.metro.findByStoreName("NotificationSettingsStore");
      if (!settingsStore || typeof settingsStore.isSoundDisabled !== "function") {
        vendetta.ui.toasts.showToast("Mute Voice Sounds: not compatible with this Discord version");
        throw new Error("NotificationSettingsStore.isSoundDisabled not found");
      }

      WATCHED.concat(["AuthenticationStore", "MediaEngineStore"]).forEach(function (name) {
        stores[name] = vendetta.metro.findByStoreName(name);
      });
      WATCHED.forEach(function (name) {
        var s = stores[name];
        if (!s || typeof s.addChangeListener !== "function") return;
        s.addChangeListener(safeTrack);
        undo.push(function () { s.removeChangeListener(safeTrack); });
      });
      safeTrack();

      undo.push(vendetta.patcher.after("isSoundDisabled", settingsStore, function (args, result) {
        next = null;
        if (result) return result;
        try {
          var v = volumeFor(args[0]);
          if (!v) return result;
          if (v.level < 1) { say(v.label + ": muted"); return true; }
          next = { sound: args[0], level: v.level, time: Date.now(), label: v.label };
        } catch (e) {}
        return result;
      }));

      try { setupVolume(undo); } catch (e) { vendetta.logger.error("Volume setup failed", e); }
      try { setupSuppression(undo); } catch (e) { vendetta.logger.error("Noise suppression setup failed", e); }
      try { setupAudio(undo); } catch (e) { vendetta.logger.error("Voice quality setup failed", e); }
    },
    onUnload: function () {
      var inCallModeOff = setCallMode && option("no_call_mode", false) && ask("SelectedChannelStore", "getVoiceChannelId");
      var original = setCallMode;
      stop();
      if (inCallModeOff) { try { original.call(audio, true); } catch (e) {} }
    },
    settings: Settings
  };
})()
