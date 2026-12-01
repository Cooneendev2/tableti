// Report button on the /found page.
//
// The phone's location is requested ONCE, and only after the button is pressed.
// That single reading is sent, then nothing else happens: no watchPosition,
// no repeated requests, no background tracking.

(function () {
  "use strict";

  var card = document.querySelector("[data-tablet-id]");
  var block = document.getElementById("report");
  var button = document.getElementById("report-button");
  var status = document.getElementById("status");
  if (!card || !block || !button || !status) return;

  // Browsers without location support (or not on HTTPS) never see the button.
  if (!("geolocation" in navigator) || !window.isSecureContext || !window.fetch) return;

  var tabletId = card.getAttribute("data-tablet-id");
  var home = card.getAttribute("data-home");
  var busy = false;
  block.hidden = false;

  button.addEventListener("click", function () {
    if (busy) return;
    busy = true;
    button.disabled = true;
    showStatus(["Waiting for your phone's location…"]);

    navigator.geolocation.getCurrentPosition(sendReading, locationFailed, {
      enableHighAccuracy: true,
      timeout: 20000,
      maximumAge: 0
    });
  });

  function sendReading(position) {
    var coords = position.coords;
    showStatus(["Sending…"]);

    fetch("/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tablet_id: tabletId,
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy
      })
    })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (data) {
          if (!response.ok) throw new Error(data.error || "The report couldn't be sent.");
          return data;
        });
      })
      .then(function (data) {
        var metres = Math.max(1, Math.round(data.accuracy_metres || coords.accuracy));
        block.hidden = true;
        showStatus([
          "Location reported. Thank you.",
          "Location accuracy reported by your device: approximately ±" + metres +
            (metres === 1 ? " metre." : " metres.")
        ], true);
      })
      .catch(function (error) {
        var reason = error && error.message && !(error instanceof TypeError)
          ? error.message
          : "Sorry, the report couldn't be sent.";
        allowRetry([reason + " No location was recorded."]);
      });
  }

  function locationFailed(error) {
    if (error.code === 1) {
      // The person chose not to share their location: respect that and stop.
      block.hidden = true;
      showStatus([
        "No location was recorded, because location sharing wasn't allowed.",
        "Please return this device to " + home + " if you can. If you meant to share your location, check that location is switched on for your browser."
      ]);
    } else {
      allowRetry(["Your phone couldn't find its location, so nothing was recorded."]);
    }
  }

  function allowRetry(lines) {
    busy = false;
    button.disabled = false;
    button.textContent = "Try again";
    showStatus(lines);
  }

  function showStatus(lines, success) {
    status.textContent = "";
    lines.forEach(function (text, i) {
      var p = document.createElement("p");
      p.textContent = text;
      if (success && i === 0) p.className = "status-ok";
      status.appendChild(p);
    });
  }
})();
