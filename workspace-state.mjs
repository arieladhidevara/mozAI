// State factory and versioned Option choice registry. Keep the public state identity stable.
export function createWorkspaceState(){return {
  reference: null, master: null, rawBase: null, rawMaster: null, masterIsBase: false, alignmentTransforms: null, sources: new Map(), groups: [], patches: new Map(),
  pendingSourceId: null, queue: [], editingPatchId: null, selectedPatchId: null,
  selectionMask: null, selectionGeometry: null, boundaryCanvas: null, selectionPoints: [], selectionPaths: [], selectionTargetPatchId: null, maskVertexDrag: null, maskMoveDrag: null, maskEditOnly: false, manualAreaSelection: false, selectionMode: 'new', lasso: [], drawing: false,
  pointerStart: null, dragFreehand: false, hoverPoint: null, shapeStart: null, shapeEnd: null,
  tool: 'select', toolIntent:null, lastPoint: null, lastCanvasPointer: null, pendingRevealOnly: false, brushTargetId: null, before: false, zoom: 1, fitZoom: 1, busy: false,
  undo: [], redo: [], serial: 1, panAnchor: null, transformDrag: null, draftGroupId: null, queuedGroupId: null, hoveredGroupId: null, selectionGeneration: 0, selectionOverlayHidden: false, forceNewSelectionGroup: false,
  projectTitle:'Untitled composition',projectTitleManual:false,brushSize:36,brushIntensity:100,focusedGroupId:null,comparePosition:50,autoObjectSelect:false,featherEnabled:false,objectMap:null,objectMapSelection:null
};}

export function createChoiceRegistry(){
  const versions=new WeakMap(),tickets=new WeakMap();
  return {version:group=>versions.get(group)||0,
    ticket:group=>tickets.get(group)||0,
    begin(group){const ticket=(tickets.get(group)||0)+1;tickets.set(group,ticket);return ticket;},
    record(group){versions.set(group,(versions.get(group)||0)+1);},
    invalidate(group){versions.set(group,(versions.get(group)||0)+1);tickets.set(group,(tickets.get(group)||0)+1);}
  };
}
