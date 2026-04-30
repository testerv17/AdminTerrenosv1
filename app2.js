const supabaseClient = supabase.createClient(
  CONFIG.SUPABASE_URL,
  CONFIG.SUPABASE_ANON_KEY
);

const DOCUMENTS_BUCKET = "terrenos-anexos";

mapboxgl.accessToken = CONFIG.MAPBOX_TOKEN;

let map;
let draw;
let currentDrawGeometry = null;
let terrenosGeojson = emptyFeatureCollection();
let coloniasGeojson = emptyFeatureCollection();
let coloniasVisible = false;
let is3DEnabled = false;
let currentStyle = "mapbox://styles/mapbox/outdoors-v12";
let currentTableFilter = "todos";
let selectedTerreno = null;
let currentDocSection = "documentos";

const estatusColors = {
  captado: "#2563eb",
  en_validacion: "#d97706",
  en_contrato: "#f59e0b",
  firmado: "#6366f1",
  activo: "#16a34a",
  vencido: "#dc2626",
  en_conflicto: "#991b1b"
};

document.addEventListener("DOMContentLoaded", () => {
  initNavigation();
  initMap();
  bindEvents();
});

function initNavigation() {
  document.querySelectorAll("[data-module]").forEach(el => {
    el.addEventListener("click", () => {
      showModule(el.dataset.module);
    });
  });
}

function showModule(moduleName) {
  document.querySelectorAll(".mod").forEach(m => m.classList.remove("visible"));
  document.getElementById(`mod-${moduleName}`).classList.add("visible");

  document.querySelectorAll(".nav-item, .sb-item").forEach(el => {
    el.classList.remove("active");
  });

  document.querySelectorAll(`[data-module="${moduleName}"]`).forEach(el => {
    el.classList.add("active");
  });

  if (moduleName === "mapa" && map) {
    setTimeout(() => map.resize(), 100);
  }
}

function initMap() {
  map = new mapboxgl.Map({
    container: "map",
    style: currentStyle,
    center: [-100.3161, 25.6866],
    zoom: 9,
    pitch: 20,
    bearing: 0
  });

  map.addControl(new mapboxgl.NavigationControl(), "top-right");

  draw = new MapboxDraw({
    displayControlsDefault: false,
    controls: {
      polygon: true,
      trash: true
    }
  });

  map.addControl(draw, "top-right");

  map.on("load", async () => {
    await loadTerrenos();
  });

  map.on("draw.create", updateDrawGeometry);
  map.on("draw.update", updateDrawGeometry);
  map.on("draw.delete", () => {
    currentDrawGeometry = null;
  });
}

function bindEvents() {
  document.getElementById("btnDrawPolygon").addEventListener("click", () => {
    showModule("mapa");
    draw.changeMode("draw_polygon");
  });

  document.getElementById("btnSaveDraw").addEventListener("click", () => {
    updateDrawGeometry();

    if (!currentDrawGeometry) {
      alert("Primero dibuja un polígono en el mapa.");
      return;
    }

    openModal();
  });

  document.getElementById("documentInput").addEventListener("change", uploadDocumentoTerreno);

  document.getElementById("goToMapDraw").addEventListener("click", () => {
    showModule("mapa");
    draw.changeMode("draw_polygon");
  });

  document.getElementById("cancelSave").addEventListener("click", closeModal);
  document.getElementById("confirmSave").addEventListener("click", saveDrawnTerreno);

  document.getElementById("geojsonInput").addEventListener("change", handleGeojsonUpload);
  document.getElementById("csvInput").addEventListener("change", handleCsvUpload);
  document.getElementById("coloniasInput").addEventListener("change", handleColoniasUpload);

  document.getElementById("toggleColonias").addEventListener("click", async () => {
    coloniasVisible = !coloniasVisible;

    if (coloniasVisible && !coloniasGeojson.features.length) {
      await loadColonias();
    }

    renderColoniasLayer();

    document.getElementById("toggleColonias").textContent =
      coloniasVisible ? "Ocultar colonias" : "Ver colonias";
  });

  document.getElementById("mapStyleSelect").addEventListener("change", e => {
    changeMapStyle(e.target.value);
  });

  document.getElementById("toggle3d").addEventListener("click", toggle3D);

  document.getElementById("estatusFilter").addEventListener("change", () => {
    renderTerrenosLayer();
  });

  document.getElementById("closeDetailPanel").addEventListener("click", () => {
    document.getElementById("terrainDetailPanel").classList.add("hidden");
  });

  document.getElementById("mapSearch").addEventListener("input", () => {
    renderTerrenosLayer();
    renderTerrenosTable();
  });

  document.getElementById("terrainSearch").addEventListener("input", renderTerrenosTable);

  document.querySelectorAll(".fchip").forEach(chip => {
    chip.addEventListener("click", () => {
      document.querySelectorAll(".fchip").forEach(c => c.classList.remove("on"));
      chip.classList.add("on");
      currentTableFilter = chip.dataset.filter || "todos";
      renderTerrenosTable();
    });
  });

  document.getElementById("downloadCsvTemplate").addEventListener("click", downloadCsvTemplate);
}

function updateDrawGeometry() {
  const data = draw.getAll();

  if (!data.features.length) {
    currentDrawGeometry = null;
    return;
  }

  currentDrawGeometry = data.features[0].geometry;
}

function openModal() {
  document.getElementById("modal").classList.remove("hidden");
}

function closeModal() {
  document.getElementById("modal").classList.add("hidden");
}

async function saveDrawnTerreno() {
  updateDrawGeometry();

  if (!currentDrawGeometry) {
    alert("No hay polígono dibujado.");
    return;
  }

  const nombre = value("nombrePredio");

  if (!nombre) {
    alert("Agrega el nombre del predio.");
    return;
  }

  const geometryToSave = forceMultiPolygonIfPolygon(currentDrawGeometry);

  const payload = {
    p_company_id: CONFIG.COMPANY_ID,
    p_nombre_predio: nombre,
    p_tipo_proyecto: value("tipoProyecto"),
    p_municipio: value("municipio"),
    p_estado: value("estado"),
    p_estatus: value("estatus"),
    p_riesgo: value("riesgo"),
    p_geometry_geojson: geometryToSave,
    p_observaciones: value("observaciones")
  };

  const { data, error } = await supabaseClient.rpc("insert_terreno_geojson", payload);

  if (error) {
    console.error("Error guardando terreno:", error);
    alert("Error guardando terreno: " + error.message);
    return;
  }

  console.log("Terreno guardado:", data);

  closeModal();
  draw.deleteAll();
  currentDrawGeometry = null;
  clearForm();

  await loadTerrenos();

  setTimeout(() => {
    renderTerrenosLayer();
    renderTerrenosTable();
    renderStats();
  }, 300);
}

async function loadTerrenos() {
  const { data, error } = await supabaseClient.rpc("get_terrenos_geojson", {
    p_company_id: CONFIG.COMPANY_ID
  });

  if (error) {
    console.error(error);
    alert("Error cargando terrenos: " + error.message);
    return;
  }

  terrenosGeojson = normalizeFeatureCollection(data);

  renderTerrenosLayer();
  renderTerrenosTable();
  renderStats();
}

function renderTerrenosLayer() {
  if (!map || !map.isStyleLoaded() || !terrenosGeojson.features.length) return;

  safeRemoveLayer("terrenos-line");
  safeRemoveLayer("terrenos-fill");
  safeRemoveSource("terrenos");

  const filtered = getFilteredTerrenosForMap();

  map.addSource("terrenos", {
    type: "geojson",
    data: filtered
  });

  map.addLayer({
    id: "terrenos-fill",
    type: "fill",
    source: "terrenos",
    paint: {
      "fill-color": [
        "match",
        ["get", "estatus"],
        "captado", estatusColors.captado,
        "en_validacion", estatusColors.en_validacion,
        "en_contrato", estatusColors.en_contrato,
        "firmado", estatusColors.firmado,
        "activo", estatusColors.activo,
        "vencido", estatusColors.vencido,
        "en_conflicto", estatusColors.en_conflicto,
        "#64748b"
      ],
      "fill-opacity": 0.42
    }
  });

  map.addLayer({
    id: "terrenos-line",
    type: "line",
    source: "terrenos",
    paint: {
      "line-color": "#ffffff",
      "line-width": 2
    }
  });

  bindTerrenosEvents();
}

function getFilteredTerrenosForMap() {
  const estatus = document.getElementById("estatusFilter").value;
  const search = document.getElementById("mapSearch").value.toLowerCase().trim();

  return {
    type: "FeatureCollection",
    features: terrenosGeojson.features.filter(f => {
      const p = f.properties || {};

      const matchStatus =
        estatus === "todos" || p.estatus === estatus;

      const matchSearch =
        !search ||
        String(p.nombre_predio || "").toLowerCase().includes(search) ||
        String(p.municipio || "").toLowerCase().includes(search) ||
        String(p.estado || "").toLowerCase().includes(search) ||
        String(p.estatus || "").toLowerCase().includes(search);

      return matchStatus && matchSearch;
    })
  };
}

function bindTerrenosEvents() {
  map.off("click", "terrenos-fill", onTerrenoClick);
  map.off("mouseenter", "terrenos-fill", onTerrenoMouseEnter);
  map.off("mouseleave", "terrenos-fill", onTerrenoMouseLeave);

  map.on("click", "terrenos-fill", onTerrenoClick);
  map.on("mouseenter", "terrenos-fill", onTerrenoMouseEnter);
  map.on("mouseleave", "terrenos-fill", onTerrenoMouseLeave);
}

function onTerrenoClick(e) {
  if (!e.features.length) return;

  const feature = e.features[0];
  showDetail(feature.properties);

  new mapboxgl.Popup()
    .setLngLat(e.lngLat)
    .setHTML(`
      <strong>${feature.properties.nombre_predio || "Terreno"}</strong><br>
      ${feature.properties.municipio || "—"}, ${feature.properties.estado || "—"}<br>
      <b>${Number(feature.properties.superficie_ha || 0).toFixed(2)} ha</b>
    `)
    .addTo(map);
}

function onTerrenoMouseEnter() {
  map.getCanvas().style.cursor = "pointer";
}

function onTerrenoMouseLeave() {
  map.getCanvas().style.cursor = "";
}

function showDetail(p) {
  document.getElementById("terrainDetailPanel").classList.remove("hidden");

  document.getElementById("detailTitle").textContent = p.nombre_predio || "Terreno";
  document.getElementById("detailSubtitle").textContent =
    `${p.municipio || "—"}, ${p.estado || "—"}`;
  document.getElementById("detailColonia").textContent = p.colonia_nombre || "Sin coincidencia";
  document.getElementById("detailCP").textContent = p.colonia_cp || "—";

  document.getElementById("detailTipo").textContent = p.tipo_proyecto || "—";
  document.getElementById("detailEstatus").textContent = formatStatus(p.estatus);
  document.getElementById("detailMunicipio").textContent = p.municipio || "—";
  document.getElementById("detailEstado").textContent = p.estado || "—";
  document.getElementById("detailHa").textContent =
    `${Number(p.superficie_ha || 0).toFixed(2)} ha`;
  document.getElementById("detailRiesgo").textContent = p.riesgo || "—";
  document.getElementById("detailObs").textContent =
    p.observaciones || "Sin observaciones.";
  selectedTerreno = p;
renderTerrainTab("expediente");
}

async function handleGeojsonUpload(event) {
  const file = event.target.files[0];
  if (!file) return;

  try {
    const text = await file.text();
    const geojson = JSON.parse(text);

    const validation = validateGeojson4326(geojson);

    if (!validation.ok) {
      alert(validation.message);
      return;
    }

    let imported = 0;
    let failed = 0;

    for (const feature of geojson.features) {
      if (!feature.geometry) continue;

      const geometry = forceMultiPolygonIfPolygon(feature.geometry);
      const props = feature.properties || {};

      const { error } = await supabaseClient.rpc("insert_terreno_geojson", {
        p_company_id: CONFIG.COMPANY_ID,
        p_nombre_predio:
          props.nombre_predio ||
          props.nombre ||
          props.NOMBRE ||
          props.name ||
          props.NOM_ASEN ||
          "Terreno importado",
        p_tipo_proyecto: props.tipo_proyecto || props.tipo || "solar",
        p_municipio: props.municipio || props.MUNICIPIO || props.NOM_MUN || "",
        p_estado: props.estado || props.ESTADO || props.NOM_ENT || "",
        p_estatus: props.estatus || "captado",
        p_riesgo: props.riesgo || "bajo",
        p_geometry_geojson: geometry,
        p_observaciones: props.observaciones || "Importado desde GeoJSON EPSG:4326"
      });

      if (error) {
        failed++;
        console.error("Error importando terreno:", error);
      } else {
        imported++;
      }
    }

    await loadTerrenos();
    alert(`Importación GeoJSON terminada.\nImportados: ${imported}\nErrores: ${failed}`);
  } catch (err) {
    console.error(err);
    alert("Error leyendo GeoJSON: " + err.message);
  } finally {
    event.target.value = "";
  }
}

async function handleCsvUpload(event) {
  const file = event.target.files[0];
  if (!file) return;

  try {
    const text = await file.text();
    const rows = parseCSV(text);
    const validation = validateCsvRows(rows);

    if (!validation.ok) {
      alert(validation.message);
      return;
    }

    let imported = 0;
    let failed = 0;

    for (const row of rows) {
      const lat = Number(row.latitud || row.latitude || row.lat);
      const lng = Number(row.longitud || row.longitude || row.lng || row.lon);

      const geometry = createSquarePolygonFromPoint(lng, lat, 60);

      const { error } = await supabaseClient.rpc("insert_terreno_geojson", {
        p_company_id: CONFIG.COMPANY_ID,
        p_nombre_predio: row.nombre || row.nombre_predio || row.name || "Terreno CSV",
        p_tipo_proyecto: row.tipo_proyecto || row.tipo || "solar",
        p_municipio: row.municipio || "",
        p_estado: row.estado || "",
        p_estatus: row.estatus || "captado",
        p_riesgo: row.riesgo || "bajo",
        p_geometry_geojson: geometry,
        p_observaciones: row.observaciones || "Importado desde CSV con latitud/longitud"
      });

      if (error) {
        failed++;
        console.error("Error importando CSV:", error);
      } else {
        imported++;
      }
    }

    await loadTerrenos();
    alert(`Importación CSV terminada.\nImportados: ${imported}\nErrores: ${failed}`);
  } catch (err) {
    console.error(err);
    alert("Error leyendo CSV: " + err.message);
  } finally {
    event.target.value = "";
  }
}

async function handleColoniasUpload(event) {
  const file = event.target.files[0];
  if (!file) return;

  try {
    const text = await file.text();
    const geojson = JSON.parse(text);

    const validation = validateGeojson4326(geojson);

    if (!validation.ok) {
      alert(
        "Archivo de colonias no válido.\n\n" +
        validation.message +
        "\n\nConvierte la capa a EPSG:4326 / WGS84 antes de importarla."
      );
      return;
    }

    const total = geojson.features.length;
    showImportProgress("Importando colonias", total);

    let imported = 0;
    let failed = 0;

    for (let i = 0; i < geojson.features.length; i++) {
      const feature = geojson.features[i];

      if (!feature.geometry) {
        failed++;
        updateImportProgress(i + 1, total);
        continue;
      }

      const p = feature.properties || {};
      const geometry = forceMultiPolygonIfPolygon(feature.geometry);

      const { error } = await supabaseClient.rpc("insert_colonia_geojson", {
        p_cvegeo: p.CVEGEO || "",
        p_cve_ent: p.CVE_ENT || "",
        p_cve_mun: p.CVE_MUN || "",
        p_cve_loc: p.CVE_LOC || "",
        p_cve_asen: p.CVE_ASEN || "",
        p_cp: p.CP || "",
        p_fecha_act: p.FECHA_ACT || "",
        p_institucion: p.INSTITUCIO || p.INSTITUCION || "",
        p_nom_asen: p.NOM_ASEN || p.NOMBRE || p.name || "Sin nombre",
        p_tipo: p.TIPO || "",
        p_shape_leng: Number(p.Shape_Leng || p.shape_leng || 0),
        p_shape_area: Number(p.Shape_Area || p.shape_area || 0),
        p_geometry_geojson: geometry
      });

      if (error) {
        failed++;
        console.error("Error importando colonia:", error);
      } else {
        imported++;
      }

      updateImportProgress(i + 1, total);
    }

    await loadColonias();

    coloniasVisible = true;
    document.getElementById("toggleColonias").textContent = "Ocultar colonias";

    renderColoniasLayer();

    alert(`Importación terminada.\nColonias importadas: ${imported}\nErrores: ${failed}`);
  } catch (err) {
    console.error(err);
    alert("Error leyendo colonias GeoJSON: " + err.message);
  } finally {
    hideImportProgress();
    event.target.value = "";
  }
}

async function loadColonias() {
  const { data, error } = await supabaseClient.rpc("get_colonias_geojson");

  if (error) {
    console.error(error);
    alert("Error cargando colonias: " + error.message);
    return;
  }

  coloniasGeojson = normalizeFeatureCollection(data);
}

function renderColoniasLayer() {
  if (!map || !map.isStyleLoaded()) return;

  safeRemoveLayer("colonias-label");
  safeRemoveLayer("colonias-line");
  safeRemoveLayer("colonias-fill");
  safeRemoveSource("colonias");

  if (!coloniasVisible || !coloniasGeojson.features.length) return;

  map.addSource("colonias", {
    type: "geojson",
    data: coloniasGeojson
  });

  const beforeId = map.getLayer("terrenos-fill") ? "terrenos-fill" : undefined;

  map.addLayer(
    {
      id: "colonias-fill",
      type: "fill",
      source: "colonias",
      paint: {
        "fill-color": "#d97706",
        "fill-opacity": 0.16
      }
    },
    beforeId
  );

  map.addLayer(
    {
      id: "colonias-line",
      type: "line",
      source: "colonias",
      paint: {
        "line-color": "#92400e",
        "line-width": 1,
        "line-opacity": 0.8
      }
    },
    beforeId
  );

  map.addLayer({
    id: "colonias-label",
    type: "symbol",
    source: "colonias",
    minzoom: 12,
    layout: {
      "text-field": ["coalesce", ["get", "nom_asen"], ""],
      "text-size": 11,
      "text-anchor": "center"
    },
    paint: {
      "text-color": "#78350f",
      "text-halo-color": "#ffffff",
      "text-halo-width": 1.5
    }
  });

  map.off("click", "colonias-fill", onColoniaClick);
  map.on("click", "colonias-fill", onColoniaClick);

  fitToFeatureCollection(coloniasGeojson);
}

function onColoniaClick(e) {
  const p = e.features[0].properties;

  new mapboxgl.Popup()
    .setLngLat(e.lngLat)
    .setHTML(`
      <strong>${p.nom_asen || "Colonia"}</strong><br>
      <b>CP:</b> ${p.cp || "—"}<br>
      <b>Tipo:</b> ${p.tipo || "—"}
    `)
    .addTo(map);
}

function renderTerrenosTable() {
  const tbody = document.getElementById("terrenosBody");
  const search = document.getElementById("terrainSearch").value.toLowerCase().trim();

  tbody.innerHTML = "";

  const rows = terrenosGeojson.features.filter(f => {
    const p = f.properties || {};

    const matchFilter =
      currentTableFilter === "todos" || p.estatus === currentTableFilter;

    const matchSearch =
      !search ||
      String(p.nombre_predio || "").toLowerCase().includes(search) ||
      String(p.municipio || "").toLowerCase().includes(search) ||
      String(p.estado || "").toLowerCase().includes(search);

    return matchFilter && matchSearch;
  });

  rows.forEach(feature => {
    const p = feature.properties || {};

    const tr = document.createElement("tr");

    tr.innerHTML = `
      <td class="name">${p.nombre_predio || "—"}</td>
      <td>${p.tipo_proyecto || "—"}</td>
      <td>${p.municipio || "—"}</td>
      <td>${p.estado || "—"}</td>
      <td>${Number(p.superficie_ha || 0).toFixed(2)}</td>
      <td>${statusPill(p.estatus)}</td>
      <td>${riskPill(p.riesgo)}</td>
      <td>
        <button class="act-btn" data-action="mapa">Mapa</button>
        <button class="act-btn" data-action="ver">Ver</button>
      </td>
    `;

    tr.querySelector('[data-action="mapa"]').addEventListener("click", () => {
      showModule("mapa");
      zoomToFeature(feature);
      showDetail(p);
    });

    tr.querySelector('[data-action="ver"]').addEventListener("click", () => {
      showDetail(p);
      showModule("mapa");
    });

    tbody.appendChild(tr);
  });
}

function renderStats() {
  const total = terrenosGeojson.features.length;

  const totalHa = terrenosGeojson.features.reduce((sum, f) => {
    return sum + Number(f.properties?.superficie_ha || 0);
  }, 0);

  const activos = terrenosGeojson.features.filter(f => {
    return f.properties?.estatus === "activo" || f.properties?.estatus === "firmado";
  }).length;

  const revision = terrenosGeojson.features.filter(f => {
    return f.properties?.estatus === "en_validacion" || f.properties?.estatus === "en_contrato";
  }).length;

  const riesgoAlto = terrenosGeojson.features.filter(f => {
    return f.properties?.riesgo === "alto" || f.properties?.estatus === "en_conflicto";
  }).length;

  setText("statTerrenos", total);
  setText("statHectareas", totalHa.toFixed(1));
  setText("statActivos", activos);
  setText("statRevision", revision);
  setText("statRiesgo", riesgoAlto);

  setText("badgeTerrenos", total);
  setText("kpiTotalTerrenos", total);
  setText("kpiTotalHa", totalHa.toFixed(1));
  setText("kpiEnRevision", revision);
  setText("kpiRiesgoAlto", riesgoAlto);
}

async function changeMapStyle(styleUrl) {
  currentStyle = styleUrl;

  const center = map.getCenter();
  const zoom = map.getZoom();
  const pitch = map.getPitch();
  const bearing = map.getBearing();

  map.setStyle(styleUrl);

  map.once("style.load", async () => {
    map.setCenter(center);
    map.setZoom(zoom);
    map.setPitch(pitch);
    map.setBearing(bearing);

    await loadTerrenos();

    if (coloniasVisible) {
      await loadColonias();
      renderColoniasLayer();
    }

    renderTerrenosLayer();

    if (is3DEnabled) {
      add3DBuildings();
    }
  });
}

function toggle3D() {
  is3DEnabled = !is3DEnabled;

  if (is3DEnabled) {
    map.easeTo({
      pitch: 60,
      bearing: -20,
      duration: 800
    });

    add3DBuildings();
    document.getElementById("toggle3d").textContent = "Quitar 3D";
  } else {
    safeRemoveLayer("3d-buildings");

    map.easeTo({
      pitch: 20,
      bearing: 0,
      duration: 800
    });

    document.getElementById("toggle3d").textContent = "Vista 3D";
  }
}

function add3DBuildings() {
  if (map.getLayer("3d-buildings")) return;

  if (!map.getSource("composite")) {
    console.warn("El estilo actual no soporta edificios 3D.");
    return;
  }

  const layers = map.getStyle().layers || [];
  const labelLayerId = layers.find(
    layer => layer.type === "symbol" && layer.layout && layer.layout["text-field"]
  )?.id;

  map.addLayer(
    {
      id: "3d-buildings",
      source: "composite",
      "source-layer": "building",
      filter: ["==", "extrude", "true"],
      type: "fill-extrusion",
      minzoom: 14,
      paint: {
        "fill-extrusion-color": "#6366f1",
        "fill-extrusion-height": ["coalesce", ["get", "height"], 20],
        "fill-extrusion-base": ["coalesce", ["get", "min_height"], 0],
        "fill-extrusion-opacity": 0.45
      }
    },
    labelLayerId
  );
}

function validateGeojson4326(geojson) {
  if (!geojson || geojson.type !== "FeatureCollection" || !Array.isArray(geojson.features)) {
    return {
      ok: false,
      message: "El archivo debe ser un GeoJSON FeatureCollection válido."
    };
  }

  if (!geojson.features.length) {
    return {
      ok: false,
      message: "El GeoJSON no contiene elementos."
    };
  }

  let invalid = 0;

  for (const feature of geojson.features) {
    if (!feature.geometry || !feature.geometry.coordinates) {
      invalid++;
      continue;
    }

    const coords = extractCoordinates(feature.geometry);

    for (const [lng, lat] of coords) {
      if (!isValidLngLat(Number(lng), Number(lat))) {
        invalid++;
        break;
      }
    }
  }

  if (invalid > 0) {
    return {
      ok: false,
      message:
        `Se detectaron ${invalid} geometrías con coordenadas inválidas.\n\n` +
        `El archivo debe estar en EPSG:4326 / WGS84.\n\n` +
        `Longitud válida: -180 a 180\nLatitud válida: -90 a 90`
    };
  }

  return { ok: true };
}

function validateCsvRows(rows) {
  if (!rows.length) {
    return {
      ok: false,
      message: "El CSV está vacío."
    };
  }

  const first = rows[0];

  const hasLat =
    "latitud" in first || "latitude" in first || "lat" in first;

  const hasLng =
    "longitud" in first || "longitude" in first || "lng" in first || "lon" in first;

  if (!hasLat || !hasLng) {
    return {
      ok: false,
      message:
        "El CSV debe incluir columnas de coordenadas.\n\n" +
        "Columnas aceptadas:\n" +
        "- latitud / latitude / lat\n" +
        "- longitud / longitude / lng / lon"
    };
  }

  let invalid = 0;

  rows.forEach(row => {
    const lat = Number(row.latitud || row.latitude || row.lat);
    const lng = Number(row.longitud || row.longitude || row.lng || row.lon);

    if (!isValidLngLat(lng, lat)) invalid++;
  });

  if (invalid > 0) {
    return {
      ok: false,
      message:
        `El CSV tiene ${invalid} filas con latitud/longitud inválida.\n\n` +
        `Ejemplo correcto:\n` +
        `nombre,latitud,longitud\n` +
        `Predio 1,25.6866,-100.3161`
    };
  }

  return { ok: true };
}

function createSquarePolygonFromPoint(lng, lat, meters) {
  const deltaLat = meters / 111320;
  const deltaLng = meters / (111320 * Math.cos(lat * Math.PI / 180));

  return {
    type: "MultiPolygon",
    coordinates: [[[
      [lng - deltaLng, lat - deltaLat],
      [lng + deltaLng, lat - deltaLat],
      [lng + deltaLng, lat + deltaLat],
      [lng - deltaLng, lat + deltaLat],
      [lng - deltaLng, lat - deltaLat]
    ]]]
  };
}

function extractCoordinates(geometry) {
  const result = [];

  function scan(coords) {
    if (!coords) return;

    if (typeof coords[0] === "number") {
      result.push(coords);
      return;
    }

    coords.forEach(scan);
  }

  scan(geometry.coordinates);
  return result;
}

function fitToFeatureCollection(fc) {
  if (!fc || !fc.features.length) return;

  const bounds = new mapboxgl.LngLatBounds();
  let valid = 0;

  fc.features.forEach(feature => {
    valid += extendBoundsFromGeometry(bounds, feature.geometry);
  });

  if (valid > 0) {
    map.fitBounds(bounds, {
      padding: 80,
      maxZoom: 15,
      duration: 800
    });
  }
}

function zoomToFeature(feature) {
  if (!feature || !feature.geometry) return;

  const bounds = new mapboxgl.LngLatBounds();
  const valid = extendBoundsFromGeometry(bounds, feature.geometry);

  if (valid > 0) {
    map.fitBounds(bounds, {
      padding: 110,
      maxZoom: 16,
      duration: 800
    });
  }
}

function extendBoundsFromGeometry(bounds, geometry) {
  let count = 0;

  extractCoordinates(geometry).forEach(([lng, lat]) => {
    if (isValidLngLat(Number(lng), Number(lat))) {
      bounds.extend([Number(lng), Number(lat)]);
      count++;
    }
  });

  return count;
}

function normalizeFeatureCollection(data) {
  if (!data) return emptyFeatureCollection();

  if (typeof data === "string") {
    try {
      return JSON.parse(data);
    } catch {
      return emptyFeatureCollection();
    }
  }

  if (data.type === "FeatureCollection") return data;

  return emptyFeatureCollection();
}

function emptyFeatureCollection() {
  return {
    type: "FeatureCollection",
    features: []
  };
}

function forceMultiPolygonIfPolygon(geometry) {
  if (!geometry) return geometry;

  if (geometry.type === "Polygon") {
    return {
      type: "MultiPolygon",
      coordinates: [geometry.coordinates]
    };
  }

  return geometry;
}

function isValidLngLat(lng, lat) {
  return (
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

function parseCSV(text) {
  const lines = text.trim().split(/\r?\n/);

  const headers = lines[0]
    .split(",")
    .map(h => h.trim().replace(/^"|"$/g, "").toLowerCase());

  return lines.slice(1).map(line => {
    const values = line
      .split(",")
      .map(v => v.trim().replace(/^"|"$/g, ""));

    const row = {};

    headers.forEach((header, i) => {
      row[header] = values[i] || "";
    });

    return row;
  });
}

function downloadCsvTemplate() {
  const content =
    "nombre,latitud,longitud,tipo_proyecto,municipio,estado,estatus,riesgo,observaciones\n" +
    "Predio Demo,25.6866,-100.3161,solar,Monterrey,Nuevo León,captado,bajo,Ejemplo EPSG4326\n";

  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = "plantilla_terrenos_epsg4326.csv";
  a.click();

  URL.revokeObjectURL(url);
}

function statusPill(status) {
  const label = formatStatus(status);

  const cls = {
    activo: "sp-grn",
    firmado: "sp-grn",
    en_validacion: "sp-amb",
    en_contrato: "sp-amb",
    captado: "sp-blu",
    vencido: "sp-red",
    en_conflicto: "sp-red"
  }[status] || "sp-acc";

  return `<span class="status-pill ${cls}"><span class="sp-dot"></span>${label}</span>`;
}

function riskPill(risk) {
  const cls = {
    bajo: "sp-grn",
    medio: "sp-amb",
    alto: "sp-red"
  }[risk] || "sp-acc";

  const label = risk || "—";

  return `<span class="status-pill ${cls}"><span class="sp-dot"></span>${label}</span>`;
}

function safeRemoveLayer(id) {
  if (map.getLayer(id)) map.removeLayer(id);
}

function safeRemoveSource(id) {
  if (map.getSource(id)) map.removeSource(id);
}

function value(id) {
  return document.getElementById(id).value.trim();
}

function clearForm() {
  ["nombrePredio", "municipio", "estado", "observaciones"].forEach(id => {
    document.getElementById(id).value = "";
  });
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function formatStatus(status) {
  const map = {
    captado: "Captado",
    en_validacion: "En validación",
    en_contrato: "En contrato",
    firmado: "Firmado",
    activo: "Activo",
    vencido: "Vencido",
    en_conflicto: "En conflicto"
  };

  return map[status] || status || "—";
}
function showImportProgress(title, total) {
  document.getElementById("importProgress").classList.remove("hidden");
  document.getElementById("importTitle").textContent = title;
  document.getElementById("importText").textContent = "Importando registros...";
  document.getElementById("importFill").style.width = "0%";
  document.getElementById("importCount").textContent = `0 / ${total}`;
}

function updateImportProgress(current, total) {
  const percent = total > 0 ? Math.round((current / total) * 100) : 0;

  document.getElementById("importFill").style.width = `${percent}%`;
  document.getElementById("importCount").textContent = `${current} / ${total}`;
  document.getElementById("importText").textContent = `Procesando... ${percent}%`;
}

function hideImportProgress() {
  document.getElementById("importProgress").classList.add("hidden");
}
document.addEventListener("click", e => {
  if (!e.target.classList.contains("terrain-tab")) return;

  document.querySelectorAll(".terrain-tab").forEach(btn => {
    btn.classList.remove("active");
  });

  e.target.classList.add("active");

  renderTerrainTab(e.target.dataset.tab);
});

async function renderTerrainTab(tab) {
  if (!selectedTerreno) return;

  currentDocSection = tab;

  const box = document.getElementById("terrainTabContent");
  const uploadBox = document.getElementById("documentUploadBox");

  uploadBox.classList.add("hidden");

  if (tab === "expediente") {
    box.innerHTML = `
      <strong>Expediente territorial</strong><br>
      Predio: ${selectedTerreno.nombre_predio || "—"}<br>
      Colonia: ${selectedTerreno.colonia_nombre || "Sin coincidencia"}<br>
      CP: ${selectedTerreno.colonia_cp || "—"}<br>
      Superficie: ${Number(selectedTerreno.superficie_ha || 0).toFixed(2)} ha
    `;
  }

  if (tab === "documentos") {
    box.innerHTML = `
      <strong>Documentos del terreno</strong><br>
      Sube y consulta anexos, contratos, escrituras, planos, permisos y evidencias.
    `;

    uploadBox.classList.remove("hidden");
    await loadDocumentosTerreno();
  }

  if (tab === "bitacora") {
    box.innerHTML = `
      <strong>Bitácora</strong><br>
      Creación del terreno, validaciones, cambios de estatus y movimientos del expediente.
    `;
  }

  if (tab === "contacto") {
    box.innerHTML = `
      <strong>Contacto / propietario</strong><br>
      Aquí se mostrará el propietario vinculado, teléfono, correo y datos de contacto.
    `;
  }
}

async function uploadDocumentoTerreno(event) {
  const file = event.target.files[0];

  if (!file || !selectedTerreno?.id) {
    alert("Selecciona primero un terreno.");
    return;
  }

  const tipoDocumento = document.getElementById("tipoDocumento").value;
  const observaciones = document.getElementById("docObservaciones").value.trim();

  const safeName = file.name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_");

  const path = `${selectedTerreno.id}/${Date.now()}_${safeName}`;

  const { error: uploadError } = await supabaseClient.storage
    .from(DOCUMENTS_BUCKET)
    .upload(path, file, {
      cacheControl: "3600",
      upsert: false
    });

  if (uploadError) {
    console.error(uploadError);
    alert("Error subiendo archivo: " + uploadError.message);
    return;
  }

  const { error: dbError } = await supabaseClient
    .from("documentos_terreno")
    .insert({
  terreno_id: selectedTerreno.id,
  seccion: currentDocSection,
  tipo_documento: tipoDocumento,
  nombre_archivo: file.name,
  storage_path: path,
  mime_type: file.type || "archivo",
  size_bytes: file.size,
  observaciones
});

  if (dbError) {
    console.error(dbError);
    alert("Archivo subido, pero no se pudo guardar el registro: " + dbError.message);
    return;
  }

  document.getElementById("docObservaciones").value = "";
  event.target.value = "";

  await loadDocumentosTerreno();

  alert("Anexo subido correctamente.");
}

async function loadDocumentosTerreno() {
  if (!selectedTerreno?.id) return;

  const { data, error } = await supabaseClient
    .from("documentos_terreno")
    .select("*")
    .eq("terreno_id", selectedTerreno.id)
    .eq("seccion", currentDocSection)
    .order("created_at", { ascending: false });

  if (error) {
    console.error(error);
    document.getElementById("documentsList").innerHTML =
      "No se pudieron cargar los documentos.";
    return;
  }

  await renderDocumentosList(data || []);
}

async function renderDocumentosList(docs) {
  const list = document.getElementById("documentsList");

  if (!docs.length) {
    list.innerHTML = `
      <div class="doc-item">
        <strong>Sin documentos</strong>
        <small>Aún no hay anexos cargados para este terreno.</small>
      </div>
    `;
    return;
  }

  let html = "";

  for (const doc of docs) {
    const { data, error } = await supabaseClient.storage
      .from("terrenos-anexos")
      .createSignedUrl(doc.storage_path, 60 * 60);

    if (error) {
      console.error("Error generando URL firmada:", error);

      html += `
        <div class="doc-item">
          <strong>${doc.tipo_documento || "Documento"}</strong>
          <small>${doc.nombre_archivo || "Archivo"}</small>
          <small>Error generando liga: ${error.message}</small>
        </div>
      `;

      continue;
    }

    html += `
      <div class="doc-item">
        <strong>${doc.tipo_documento || "Documento"}</strong>
        <small>${doc.nombre_archivo || "Archivo"}</small>
        <small>${doc.observaciones || ""}</small>
        <a href="${data.signedUrl}" target="_blank">Abrir documento</a>
      </div>
    `;
  }

  list.innerHTML = html;
}