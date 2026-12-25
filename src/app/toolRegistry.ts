import type { ToolType } from '../state/appState.ts';
import type { ToolProtocol } from '../tools/toolProtocol.ts';
import { lineTool as lineToolProtocol } from '../tools/lineTool.ts';
import { penTool } from '../tools/penTool.ts';
import { arrowTool } from '../tools/arrowTool.ts';
import { ellipseTool } from '../tools/ellipseTool.ts';
import { polygonAreaTool } from '../tools/polygonAreaTool.ts';
import { boxTool } from '../tools/boxTool.ts';
import { textTool } from '../tools/textTool.ts';
import { countTool } from '../tools/countTool.ts';
import { panTool } from '../tools/panTool.ts';
import { scaleSetTool } from '../tools/scaleSetTool.ts';
import { measureLinearTool } from '../tools/measureLinearTool.ts';
import { measureRectTool } from '../tools/measureRectTool.ts';
import { measurePolyTool } from '../tools/measurePolyTool.ts';
import { selectTool } from '../tools/selectTool.ts';

export const toolProtocols: Record<ToolType, ToolProtocol> = {
  'line': lineToolProtocol,
  'pen': penTool,
  'arrow': arrowTool,
  'ellipse': ellipseTool,
  'polygon-area': polygonAreaTool,
  // Migration commit (1455e54) dropped these four from the map — every click on their
  // toolbar buttons resolved to setActiveTool(undefined), i.e. a dead tool with no listeners.
  'box': boxTool,
  'text': textTool,
  'count': countTool,
  'pan': panTool,
  'scale-set': scaleSetTool,
  'measure-linear': measureLinearTool,
  'measure-rect': measureRectTool,
  'measure-poly': measurePolyTool,
  'select': selectTool,
};
