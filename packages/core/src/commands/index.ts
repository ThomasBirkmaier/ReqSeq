// Registry of all command implementations (ADR-0002 rule 2).
//
// To add a command: write `commands/<group>/<action>.ts` that default-exports
// `defineCommand({ name: "<group>.<action>", run })` for the catalog entry schemas/commands/<group>.<action>.json
// (input and output are typed from the catalog, generated/types.ts), import it here and add it to
// the list (keep both sorted by name). A command whose dependencies would slow down every start is
// listed as `lazyCommand(name, () => import(...))` instead, which imports it on its first call (#178).
// commands/registry.test.ts checks that files, this list and the catalog agree.
import type { AnyCommand } from "../catalog.js";
import { lazyCommand } from "../catalog.js";
import baselineChanges from "./baseline/changes.js";
import baselineCompare from "./baseline/compare.js";
import baselineCreate from "./baseline/create.js";
import baselineGet from "./baseline/get.js";
import baselineList from "./baseline/list.js";
import baselinePrepare from "./baseline/prepare.js";
import dataExport from "./data/export.js";
import dataStore from "./data/store.js";
import elementAddAttachment from "./element/addAttachment.js";
import elementAssignCriterionKeys from "./element/assignCriterionKeys.js";
import elementBulkUpdate from "./element/bulkUpdate.js";
import elementCreate from "./element/create.js";
import elementFacets from "./element/facets.js";
import elementGet from "./element/get.js";
import elementList from "./element/list.js";
import elementReadImage from "./element/readImage.js";
import elementResolve from "./element/resolve.js";
import elementSearchFields from "./element/searchFields.js";
import elementSetStatus from "./element/setStatus.js";
import elementSupersede from "./element/supersede.js";
import elementUpdate from "./element/update.js";
import evidenceCoverage from "./evidence/coverage.js";
import evidenceDegree from "./evidence/degree.js";
import evidenceEnrichJunit from "./evidence/enrichJunit.js";
import evidenceList from "./evidence/list.js";
import evidenceRecord from "./evidence/record.js";
import evidenceStatus from "./evidence/status.js";
import evidenceWithoutPassedTest from "./evidence/withoutPassedTest.js";
import filterDelete from "./filter/delete.js";
import filterList from "./filter/list.js";
import filterRename from "./filter/rename.js";
import filterSave from "./filter/save.js";
import perspectiveDelete from "./perspective/delete.js";
import perspectiveList from "./perspective/list.js";
import perspectiveRename from "./perspective/rename.js";
import perspectiveSave from "./perspective/save.js";
import hintConfirm from "./hint/confirm.js";
import hintList from "./hint/list.js";
import metamodelAddProperty from "./metamodel/addProperty.js";
import metamodelAddRelationKind from "./metamodel/addRelationKind.js";
import metamodelAddStatus from "./metamodel/addStatus.js";
import metamodelAddType from "./metamodel/addType.js";
import metamodelChangeProperty from "./metamodel/changeProperty.js";
import metamodelChangeRelationKind from "./metamodel/changeRelationKind.js";
import metamodelChangeStatus from "./metamodel/changeStatus.js";
import metamodelChangeType from "./metamodel/changeType.js";
import metamodelGet from "./metamodel/get.js";
import metamodelMermaid from "./metamodel/mermaid.js";
import metamodelRemoveProperty from "./metamodel/removeProperty.js";
import metamodelRemoveRelationKind from "./metamodel/removeRelationKind.js";
import metamodelRemoveStatus from "./metamodel/removeStatus.js";
import metamodelRemoveType from "./metamodel/removeType.js";
import relationAdd from "./relation/add.js";
import relationOptions from "./relation/options.js";
import relationRemove from "./relation/remove.js";
import toolGuide from "./tool/guide.js";
import toolInfo from "./tool/info.js";
import traceAffected from "./trace/affected.js";
import traceChain from "./trace/chain.js";
import traceGraph from "./trace/graph.js";
import traceMatrix from "./trace/matrix.js";
import traceMermaid from "./trace/mermaid.js";
import traceNeighbourhood from "./trace/neighbourhood.js";
import traceRelated from "./trace/related.js";
import variantDiff from "./variant/diff.js";
import variantExclude from "./variant/exclude.js";
import workspaceActivity from "./workspace/activity.js";
import workspaceAgents from "./workspace/agents.js";
import workspaceCheck from "./workspace/check.js";
import workspaceConnectAgent from "./workspace/connectAgent.js";
import workspaceForget from "./workspace/forget.js";
import workspaceInit from "./workspace/init.js";
import workspaceListFolder from "./workspace/listFolder.js";
import workspaceMarkOpened from "./workspace/markOpened.js";
import workspacePinVersion from "./workspace/pinVersion.js";
import workspaceRecent from "./workspace/recent.js";
import workspaceStatus from "./workspace/status.js";

export const commands: readonly AnyCommand[] = [
  baselineChanges,
  baselineCompare,
  baselineCreate,
  baselineGet,
  baselineList,
  baselinePrepare,
  dataExport,
  dataStore,
  elementAddAttachment,
  elementAssignCriterionKeys,
  elementBulkUpdate,
  elementCreate,
  elementFacets,
  elementGet,
  elementList,
  elementReadImage,
  elementResolve,
  lazyCommand("element.search", () => import("./element/search.js")),
  elementSearchFields,
  elementSetStatus,
  elementSupersede,
  elementUpdate,
  evidenceCoverage,
  evidenceDegree,
  evidenceEnrichJunit,
  evidenceList,
  evidenceRecord,
  evidenceStatus,
  evidenceWithoutPassedTest,
  filterDelete,
  filterList,
  filterRename,
  filterSave,
  hintConfirm,
  hintList,
  lazyCommand("html.export", () => import("./html/export.js")),
  metamodelAddProperty,
  metamodelAddRelationKind,
  metamodelAddStatus,
  metamodelAddType,
  metamodelChangeProperty,
  metamodelChangeRelationKind,
  metamodelChangeStatus,
  metamodelChangeType,
  metamodelGet,
  metamodelMermaid,
  metamodelRemoveProperty,
  metamodelRemoveRelationKind,
  metamodelRemoveStatus,
  metamodelRemoveType,
  perspectiveDelete,
  perspectiveList,
  perspectiveRename,
  perspectiveSave,
  relationAdd,
  relationOptions,
  relationRemove,
  lazyCommand("reqif.analyze", () => import("./reqif/analyze.js")),
  lazyCommand("reqif.export", () => import("./reqif/export.js")),
  lazyCommand("reqif.import", () => import("./reqif/import.js")),
  lazyCommand("reqif.saveMapping", () => import("./reqif/saveMapping.js")),
  lazyCommand("tool.addToClients", () => import("./tool/addToClients.js")),
  lazyCommand("tool.clients", () => import("./tool/clients.js")),
  lazyCommand("tool.declineClients", () => import("./tool/declineClients.js")),
  toolGuide,
  toolInfo,
  lazyCommand("tool.removeFromClients", () => import("./tool/removeFromClients.js")),
  traceAffected,
  traceChain,
  traceGraph,
  traceMatrix,
  traceMermaid,
  traceNeighbourhood,
  traceRelated,
  variantDiff,
  variantExclude,
  workspaceActivity,
  workspaceAgents,
  workspaceCheck,
  workspaceConnectAgent,
  workspaceForget,
  workspaceInit,
  workspaceListFolder,
  workspaceMarkOpened,
  workspacePinVersion,
  workspaceRecent,
  workspaceStatus,
];
