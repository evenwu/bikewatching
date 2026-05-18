import * as d3 from 'https://cdn.jsdelivr.net/npm/d3@7.9.0/+esm';

import mapboxgl from 'https://cdn.jsdelivr.net/npm/mapbox-gl@2.15.0/+esm';

// Check that Mapbox GL JS is loaded
console.log('Mapbox GL JS Loaded:', mapboxgl);

let timeFilter = -1;

function computeStationTraffic(stations, trips) {

    // Compute departures
    const departures = d3.rollup(
        trips,
        v => v.length,
        d => d.start_station_id
    );

    // Compute arrivals
    const arrivals = d3.rollup(
        trips,
        v => v.length,
        d => d.end_station_id
    );

    // Update each station
    return stations.map(station => {
        let id = station.short_name;

        station.arrivals = arrivals.get(id) ?? 0;
        station.departures = departures.get(id) ?? 0;
        station.totalTraffic = station.arrivals + station.departures;

        return station;
    });
}

function minutesSinceMidnight(date) {
    return date.getHours() * 60 + date.getMinutes();
}

function filterTripsbyTime(trips, timeFilter) {
  return timeFilter === -1
    ? trips // If no filter is applied (-1), return all trips
    : trips.filter((trip) => {
        // Convert trip start and end times to minutes since midnight
        const startedMinutes = minutesSinceMidnight(trip.started_at);
        const endedMinutes = minutesSinceMidnight(trip.ended_at);

        // Include trips that started or ended within 60 minutes of the selected time
        return (
          Math.abs(startedMinutes - timeFilter) <= 60 ||
          Math.abs(endedMinutes - timeFilter) <= 60
        );
      });
}

function formatTime(minutes) {
    const date = new Date(0, 0, 0, 0, minutes);
    return date.toLocaleString("en-US", { timeStyle: "short" });
}

// Set your Mapbox access token here
mapboxgl.accessToken = 'pk.eyJ1Ijoid2V3MDYyIiwiYSI6ImNtcDk5ZTdsNjAzcjIyeG9pbXN5d3pxNmQifQ.nACoTq0kzT4v8_ezsToVtQ';

// Initialize the map
const map = new mapboxgl.Map({
  container: 'map', // ID of the div where the map will render
  style: 'mapbox://styles/mapbox/light-v11', // Map style
  center: [-71.09415, 42.36027], // [longitude, latitude]
  zoom: 12, // Initial zoom level
  minZoom: 5, // Minimum allowed zoom
  maxZoom: 18, // Maximum allowed zoom
});

// Shared styling for both Boston + Cambridge
const laneStyle = {
    "line-color": "#1db160",
    "line-width": 4,
    "line-opacity": 0.3
};

// Helper: convert lon/lat → pixel coords
function getCoords(station) {
  const point = new mapboxgl.LngLat(+station.lon, +station.lat); // Convert lon/lat to Mapbox LngLat
  const { x, y } = map.project(point); // Project to pixel coordinates
  return { cx: x, cy: y }; // Return as object for use in SVG attributes
}

// Wait for the map to finish loading before adding data
map.on("load", async () => {

    // --- Boston bike lanes ---
    map.addSource("boston_route", {
        type: "geojson",
        data: "https://bostonopendata-boston.opendata.arcgis.com/datasets/boston::existing-bike-network-2022.geojson"
    });

    map.addLayer({
        id: "bike-lanes",
        type: "line",
        source: "boston_route",
        paint: laneStyle
    });

    // --- Cambridge bike lanes ---
    map.addSource("cambridge_route", {
        type: "geojson",
        data: "https://raw.githubusercontent.com/cambridgegis/cambridgegis_data/main/Recreation/Bike_Facilities/RECREATION_BikeFacilities.geojson"
    });

    map.addLayer({
        id: "cambridge-lanes",
        type: "line",
        source: "cambridge_route",
        paint: laneStyle
    });

    // --- Load station JSON ---
    const stationData = await d3.json("https://dsc106.com/labs/lab07/data/bluebikes-stations.json");
    let stations = stationData.data.stations;

    // --- Load traffic CSV ---
    let trips = await d3.csv(
        "https://dsc106.com/labs/lab07/data/bluebikes-traffic-2024-03.csv",
        trip => {
            trip.started_at = new Date(trip.started_at);
            trip.ended_at = new Date(trip.ended_at);
            return trip;
        }
    );

    stations = computeStationTraffic(stations, trips);

    let stationFlow = d3.scaleQuantize()
        .domain([0, 1])
        .range([0, 0.5, 1]);

    // --- Create radius scale ---
    const radiusScale = d3
        .scaleSqrt()
        .domain([0, d3.max(stations, d => d.totalTraffic)])
        .range([0, 25]);

    // --- Select SVG overlay ---
    const svg = d3.select("#map").select("svg");

    // --- Draw station circles ---
    const circles = svg
        .selectAll("circle")
        .data(stations, (d) => d.short_name)
        .enter()
        .append("circle")
        .attr("r", (d) => radiusScale(d.totalTraffic))
        .attr("fill", "steelblue")
        .attr("stroke", "white")
        .attr("stroke-width", 1)
        .attr("opacity", 0.8)
        .style("--departure-ratio", d => stationFlow(d.departures / d.totalTraffic))
        .each(function (d) {
            d3.select(this)
                .append("title")
                .text(
                    `${d.totalTraffic} trips (${d.departures} departures, ${d.arrivals} arrivals)`
                );
        });

    // --- Position circles ---
    function updatePositions() {

        // Cache projection for all stations
        stations.forEach(station => {
            const { x, y } = map.project([+station.lon, +station.lat]);
            station.cx = x;
            station.cy = y;
        });

        // Apply cached values to circles
        circles
            .attr("cx", d => d.cx)
            .attr("cy", d => d.cy);
    }

    updatePositions();

    let needsUpdate = false;

    function scheduleUpdate() {
        if (!needsUpdate) {
            needsUpdate = true;
            requestAnimationFrame(() => {
                updatePositions();
                needsUpdate = false;
            });
        }
    }

    // --- Update on map movement ---
    map.on("move", scheduleUpdate);
    map.on("zoom", scheduleUpdate);
    map.on("resize", scheduleUpdate);
    map.on("moveend", scheduleUpdate);



    // --- Reactivity ---
    const timeSlider = document.getElementById('time-slider');
    const selectedTime = document.getElementById('selected-time');
    const anyTimeLabel = document.getElementById('any-time');

    function updateTimeDisplay() {
        let timeFilter = Number(timeSlider.value); // Get slider value

        if (timeFilter === -1) {
            selectedTime.textContent = ''; // Clear time display
            anyTimeLabel.style.display = 'block'; // Show "(any time)"
        } else {
            selectedTime.textContent = formatTime(timeFilter); // Display formatted time
            anyTimeLabel.style.display = 'none'; // Hide "(any time)"
        }

        // Call updateScatterPlot to reflect the changes on the map
        updateScatterPlot(timeFilter);
    }

    function updateScatterPlot(timeFilter) {
        // Get only the trips that match the selected time filter
        const filteredTrips = filterTripsbyTime(trips, timeFilter);

        // Recompute station traffic based on the filtered trips
        const filteredStations = computeStationTraffic(stations, filteredTrips);

        timeFilter === -1 ? radiusScale.range([0, 25]) : radiusScale.range([3, 50]);

        // Update the scatterplot by adjusting the radius of circles
        circles
            .data(filteredStations, d => d.short_name)
            .join("circle")
            .attr("r", d => radiusScale(d.totalTraffic))
            .style("--departure-ratio", d => stationFlow(d.departures / d.totalTraffic));
    }

    timeSlider.addEventListener('input', updateTimeDisplay);
    updateTimeDisplay();
});