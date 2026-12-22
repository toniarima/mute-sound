(function () {
  var React = vendetta.metro.common.React;
  var RN = vendetta.metro.common.ReactNative;
  var storage = vendetta.plugin.storage;
  var h = React.createElement;

  // [storage key, label, description, Discord sound names, muted by default]
  var GROUPS = [
    ["You", [
      ["mute", "Mute / unmute", null, ["mute", "unmute"], true],
      ["deafen", "Deafen / undeafen", null, ["deafen", "undeafen"], true],
      ["camera", "Camera on / off", null, ["camera_on", "camera_off"], false],
      ["ptt", "Push to talk", null, ["ptt_start", "ptt_stop"], false],
      ["disconnect", "Disconnect / reconnect", "Muting this means no sound if your call drops", ["disconnect", "reconnect"], false]
    ]],
    ["Other people", [
      ["join", "Someone joins", "Also the sound when you join", ["user_join"], true],
      ["leave", "Someone leaves", null, ["user_leave"], true],
      ["moved", "Moved to another channel", null, ["user_moved"], false]
    ]],
    ["Streams, activities and calls", [
      ["stream", "Stream starts / ends", null, ["stream_started", "stream_ended"], false],
      ["viewers", "Stream viewer joins / leaves", null, ["stream_user_joined", "stream_user_left"], false],
      ["activity", "Activity sounds", null, ["activity_launch", "activity_end", "activity_user_join", "activity_user_left", "activity_user_leave"], false],
      ["calling", "Outgoing call ringing", null, ["call_calling"], false]
    ]]
  ];

  var rows = [];
  var bySound = {};
  GROUPS.forEach(function (group) {
    group[1].forEach(function (row) {
      rows.push(row);
      row[3].forEach(function (sound) { bySound[sound] = row; });
    });
  });

  function isMuted(row) {
    var saved = storage[row[0]];
    return typeof saved === "boolean" ? saved : row[4];
  }

  var unpatch = null;

  function Settings() {
    var refresh = React.useReducer(function (n) { return n + 1; }, 0)[1];
    var ui = vendetta.metro.findByProps("TableSwitchRow", "TableRowGroup");
    var Group = ui.TableRowGroup;
    var Switch = ui.TableSwitchRow;
    var allMuted = rows.every(isMuted);

    function group(title, children) {
      return h(RN.View, { key: title, style: { marginBottom: 24 } },
        h.apply(null, [Group, { title: title }].concat(children)));
    }

    return h(RN.ScrollView, {
      style: { flex: 1 },
      contentContainerStyle: { paddingHorizontal: 16, paddingTop: 24, paddingBottom: 48 }
    },
      group("On = muted", [h(Switch, {
        key: "all",
        label: "Mute everything below",
        value: allMuted,
        onValueChange: function (value) {
          rows.forEach(function (row) { storage[row[0]] = value; });
          refresh();
        }
      })]),
      GROUPS.map(function (entry) {
        return group(entry[0], entry[1].map(function (row) {
          return h(Switch, {
            key: row[0],
            label: row[1],
            subLabel: row[2] || undefined,
            value: isMuted(row),
            onValueChange: function (value) {
              storage[row[0]] = value;
              refresh();
            }
          });
        }));
      })
    );
  }

  return {
    onLoad: function () {
      // Discord mobile already asks this store before playing a voice sound.
      // It just has no menu for it, so we answer the question ourselves.
      var store = vendetta.metro.findByStoreName("NotificationSettingsStore");
      if (!store || typeof store.isSoundDisabled !== "function") {
        vendetta.ui.toasts.showToast("Mute Voice Sounds: not compatible with this Discord version");
        throw new Error("NotificationSettingsStore.isSoundDisabled not found");
      }
      unpatch = vendetta.patcher.after("isSoundDisabled", store, function (args, result) {
        var row = bySound[args[0]];
        return result || !!(row && isMuted(row));
      });
    },
    onUnload: function () {
      if (unpatch) unpatch();
      unpatch = null;
    },
    settings: Settings
  };
})()
