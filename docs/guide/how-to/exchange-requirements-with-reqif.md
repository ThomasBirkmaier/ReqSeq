---
title: Exchange requirements with ReqIF
description: Analyse a ReqIF file, save its mapping, import it and its next delivery, and export a package, a selection or your statements back to the source.
---

ReqIF 1.2 is the exchange format of tools like DOORS Next or Polarion. ReqSeq reads a `.reqif` file, not `.reqifz`, in this order:

1. The analysis lists the types, attributes, relation types and enumeration values of the file that no mapping covers yet, each attribute with its datatype, whether it is multi-valued, and any enumeration values (SR-168). It writes nothing.
2. The mapping says what each becomes in your metamodel, or leaves it out. It is a YAML file in the mapping folder (`reqif/` by default), one per source; your metamodel stays unchanged. `omit-others: true` leaves out every type and attribute it does not name (SR-169). Of several attributes for one target, the first in the mapping with a value counts (SR-053). Imports of other tools' files store the source's types there (`source-model`).
3. The import creates one element per object, all or nothing, turns XHTML text into Markdown, and lists as losses what it leaves out. Each element keeps its origin: source, source identifier, import date and delivery.
4. The next delivery of the same source updates these elements in place. Its analysis shows new, changed and dropped requirements, dropped ones only listed. An element changed both locally and in the delivery is a conflict: the import refuses with `reqif.conflict` until you take the delivery or keep yours.

The export writes a package or any selection and can leave out properties; a relation or criterion validity naming an element outside it keeps only ID and version. After import, these and text references name the imported elements, also of earlier deliveries; `workspace check` reports others. With the mapping, it writes your statements back under the source's identifiers, also in the source's model, or the requirements in that model, where a STRING attribute gets the text without formatting. A file that ReqSeq exported imports without a mapping. Missing parent folders are created only in a repository (SR-207 AK4, AK6).

## Web UI

1. Open **Import ReqIF** in the rail. Type the workspace-relative paths of the ReqIF file and, for another tool's file, its mapping, then click **Check file** to preview the import.
2. Without a mapping file, **Map the file** lets you choose what each part of the file becomes. Each attribute shows its datatype; enumeration values appear once it goes to a property with fixed values. **Leave out everything not named** leaves out types and attributes without a choice, not enumeration values. **Save mapping** saves it and rechecks the file.
3. Name the delivery, and the source when you map the file, and import. For the next delivery, each conflict offers **Take the delivery** or **Keep mine**.
4. **Export** in the rail writes the whole workspace as one ReqIF file under **ReqIF**. Exporting a package alone, the statements or the source model needs the CLI, API or MCP.

## CLI

From a new workspace, the first delivery:

```sh
reqseq workspace init . "Wind sensor"
```

```xml title="delivery-1.reqif"
<?xml version="1.0" encoding="UTF-8"?>
<REQ-IF xmlns="http://www.omg.org/spec/ReqIF/20110401/reqif.xsd" xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <THE-HEADER>
    <REQ-IF-HEADER IDENTIFIER="header">
      <CREATION-TIME>2026-11-02T09:00:00Z</CREATION-TIME>
      <REQ-IF-TOOL-ID>Customer tool</REQ-IF-TOOL-ID>
      <REQ-IF-VERSION>1.0</REQ-IF-VERSION>
      <SOURCE-TOOL-ID>Customer tool</SOURCE-TOOL-ID>
      <TITLE>Wind sensor, delivery 1</TITLE>
    </REQ-IF-HEADER>
  </THE-HEADER>
  <CORE-CONTENT>
    <REQ-IF-CONTENT>
      <DATATYPES>
        <DATATYPE-DEFINITION-STRING IDENTIFIER="string" MAX-LENGTH="1000"/>
        <DATATYPE-DEFINITION-XHTML IDENTIFIER="xhtml"/>
      </DATATYPES>
      <SPEC-TYPES>
        <SPEC-OBJECT-TYPE IDENTIFIER="req" LONG-NAME="Customer Requirement">
          <SPEC-ATTRIBUTES>
            <ATTRIBUTE-DEFINITION-STRING IDENTIFIER="name" LONG-NAME="ReqIF.Name"><TYPE><DATATYPE-DEFINITION-STRING-REF>string</DATATYPE-DEFINITION-STRING-REF></TYPE></ATTRIBUTE-DEFINITION-STRING>
            <ATTRIBUTE-DEFINITION-XHTML IDENTIFIER="text" LONG-NAME="ReqIF.Text"><TYPE><DATATYPE-DEFINITION-XHTML-REF>xhtml</DATATYPE-DEFINITION-XHTML-REF></TYPE></ATTRIBUTE-DEFINITION-XHTML>
            <ATTRIBUTE-DEFINITION-STRING IDENTIFIER="note" LONG-NAME="Internal Note"><TYPE><DATATYPE-DEFINITION-STRING-REF>string</DATATYPE-DEFINITION-STRING-REF></TYPE></ATTRIBUTE-DEFINITION-STRING>
          </SPEC-ATTRIBUTES>
        </SPEC-OBJECT-TYPE>
      </SPEC-TYPES>
      <SPEC-OBJECTS>
        <SPEC-OBJECT IDENTIFIER="CR-1" LAST-CHANGE="2026-11-02T09:00:00Z">
          <TYPE><SPEC-OBJECT-TYPE-REF>req</SPEC-OBJECT-TYPE-REF></TYPE>
          <VALUES>
            <ATTRIBUTE-VALUE-STRING THE-VALUE="Measure the wind"><DEFINITION><ATTRIBUTE-DEFINITION-STRING-REF>name</ATTRIBUTE-DEFINITION-STRING-REF></DEFINITION></ATTRIBUTE-VALUE-STRING>
            <ATTRIBUTE-VALUE-XHTML><DEFINITION><ATTRIBUTE-DEFINITION-XHTML-REF>text</ATTRIBUTE-DEFINITION-XHTML-REF></DEFINITION><THE-VALUE><xhtml:div>The sensor measures the wind speed.</xhtml:div></THE-VALUE></ATTRIBUTE-VALUE-XHTML>
            <ATTRIBUTE-VALUE-STRING THE-VALUE="Checked"><DEFINITION><ATTRIBUTE-DEFINITION-STRING-REF>note</ATTRIBUTE-DEFINITION-STRING-REF></DEFINITION></ATTRIBUTE-VALUE-STRING>
          </VALUES>
        </SPEC-OBJECT>
        <SPEC-OBJECT IDENTIFIER="CR-2" LAST-CHANGE="2026-11-02T09:00:00Z">
          <TYPE><SPEC-OBJECT-TYPE-REF>req</SPEC-OBJECT-TYPE-REF></TYPE>
          <VALUES>
            <ATTRIBUTE-VALUE-STRING THE-VALUE="Measure the direction"><DEFINITION><ATTRIBUTE-DEFINITION-STRING-REF>name</ATTRIBUTE-DEFINITION-STRING-REF></DEFINITION></ATTRIBUTE-VALUE-STRING>
            <ATTRIBUTE-VALUE-XHTML><DEFINITION><ATTRIBUTE-DEFINITION-XHTML-REF>text</ATTRIBUTE-DEFINITION-XHTML-REF></DEFINITION><THE-VALUE><xhtml:div>The sensor measures the wind direction.</xhtml:div></THE-VALUE></ATTRIBUTE-VALUE-XHTML>
          </VALUES>
        </SPEC-OBJECT>
      </SPEC-OBJECTS>
    </REQ-IF-CONTENT>
  </CORE-CONTENT>
</REQ-IF>
```

```sh
reqseq reqif analyze delivery-1.reqif
```

```text title="Output"
The import would give 0 new elements, 0 changed, 0 conflicts, 0 dropped and 4 unmapped.
unmapped:
  - kind: type
    source: Customer Requirement
  - kind: attribute
    source: ReqIF.Name
    sourceType: Customer Requirement
    datatype: string
    multiValued: false
  - kind: attribute
    source: ReqIF.Text
    sourceType: Customer Requirement
    datatype: xhtml
    multiValued: false
  - kind: attribute
    source: Internal Note
    sourceType: Customer Requirement
    datatype: string
    multiValued: false
...
```

The mapping makes each customer requirement a system requirement, leaves out the internal note, and names the attribute that takes your statement back:

```json title="mapping.json"
{
  "mapping": {
    "reqseq-reqif-mapping": 1,
    "source": { "name": "Customer" },
    "types": [{ "source": "Customer Requirement", "type": "system-requirement" }],
    "attributes": [
      { "source": "ReqIF.Name", "property": "title" },
      { "source": "ReqIF.Text", "property": "text" },
      { "source": "Internal Note", "omit": true }
    ],
    "statement": { "property": "statement", "attribute": "Supplier Statement" }
  }
}
```

```sh
reqseq reqif save-mapping --input @mapping.json
reqseq reqif import delivery-1.reqif "Delivery 1" --mapping reqif/customer.yaml
```

```text title="Output"
Imported delivery Delivery 1: 2 created, 0 updated, 0 kept and 0 dropped; 1 loss; 3 files written.
created:
  - identifier: CR-1
...
  - identifier: CR-2
...
losses:
  - identifier: CR-1
...
    code: omitted-attribute
    reason: the mapping omits its attribute Internal Note
files:
  Customer/...
  Customer/...
  reqif/customer.yaml
No problems.
```

The second delivery changes CR-1, drops CR-2 and adds CR-3:

```xml title="delivery-2.reqif"
<?xml version="1.0" encoding="UTF-8"?>
<REQ-IF xmlns="http://www.omg.org/spec/ReqIF/20110401/reqif.xsd" xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <THE-HEADER>
    <REQ-IF-HEADER IDENTIFIER="header">
      <CREATION-TIME>2026-11-09T09:00:00Z</CREATION-TIME>
      <REQ-IF-TOOL-ID>Customer tool</REQ-IF-TOOL-ID>
      <REQ-IF-VERSION>1.0</REQ-IF-VERSION>
      <SOURCE-TOOL-ID>Customer tool</SOURCE-TOOL-ID>
      <TITLE>Wind sensor, delivery 2</TITLE>
    </REQ-IF-HEADER>
  </THE-HEADER>
  <CORE-CONTENT>
    <REQ-IF-CONTENT>
      <DATATYPES>
        <DATATYPE-DEFINITION-STRING IDENTIFIER="string" MAX-LENGTH="1000"/>
        <DATATYPE-DEFINITION-XHTML IDENTIFIER="xhtml"/>
      </DATATYPES>
      <SPEC-TYPES>
        <SPEC-OBJECT-TYPE IDENTIFIER="req" LONG-NAME="Customer Requirement">
          <SPEC-ATTRIBUTES>
            <ATTRIBUTE-DEFINITION-STRING IDENTIFIER="name" LONG-NAME="ReqIF.Name"><TYPE><DATATYPE-DEFINITION-STRING-REF>string</DATATYPE-DEFINITION-STRING-REF></TYPE></ATTRIBUTE-DEFINITION-STRING>
            <ATTRIBUTE-DEFINITION-XHTML IDENTIFIER="text" LONG-NAME="ReqIF.Text"><TYPE><DATATYPE-DEFINITION-XHTML-REF>xhtml</DATATYPE-DEFINITION-XHTML-REF></TYPE></ATTRIBUTE-DEFINITION-XHTML>
          </SPEC-ATTRIBUTES>
        </SPEC-OBJECT-TYPE>
      </SPEC-TYPES>
      <SPEC-OBJECTS>
        <SPEC-OBJECT IDENTIFIER="CR-1" LAST-CHANGE="2026-11-09T09:00:00Z">
          <TYPE><SPEC-OBJECT-TYPE-REF>req</SPEC-OBJECT-TYPE-REF></TYPE>
          <VALUES>
            <ATTRIBUTE-VALUE-STRING THE-VALUE="Measure the wind"><DEFINITION><ATTRIBUTE-DEFINITION-STRING-REF>name</ATTRIBUTE-DEFINITION-STRING-REF></DEFINITION></ATTRIBUTE-VALUE-STRING>
            <ATTRIBUTE-VALUE-XHTML><DEFINITION><ATTRIBUTE-DEFINITION-XHTML-REF>text</ATTRIBUTE-DEFINITION-XHTML-REF></DEFINITION><THE-VALUE><xhtml:div>The sensor measures the wind speed every second.</xhtml:div></THE-VALUE></ATTRIBUTE-VALUE-XHTML>
          </VALUES>
        </SPEC-OBJECT>
        <SPEC-OBJECT IDENTIFIER="CR-3" LAST-CHANGE="2026-11-09T09:00:00Z">
          <TYPE><SPEC-OBJECT-TYPE-REF>req</SPEC-OBJECT-TYPE-REF></TYPE>
          <VALUES>
            <ATTRIBUTE-VALUE-STRING THE-VALUE="Measure gusts"><DEFINITION><ATTRIBUTE-DEFINITION-STRING-REF>name</ATTRIBUTE-DEFINITION-STRING-REF></DEFINITION></ATTRIBUTE-VALUE-STRING>
            <ATTRIBUTE-VALUE-XHTML><DEFINITION><ATTRIBUTE-DEFINITION-XHTML-REF>text</ATTRIBUTE-DEFINITION-XHTML-REF></DEFINITION><THE-VALUE><xhtml:div>The sensor measures gusts above 25 knots.</xhtml:div></THE-VALUE></ATTRIBUTE-VALUE-XHTML>
          </VALUES>
        </SPEC-OBJECT>
      </SPEC-OBJECTS>
    </REQ-IF-CONTENT>
  </CORE-CONTENT>
</REQ-IF>
```

```sh
reqseq reqif analyze delivery-2.reqif --mapping reqif/customer.yaml
```

```text title="Output"
The import would give 1 new element, 1 changed, 0 conflicts, 1 dropped and 0 unmapped.
unmapped: none
new:
  - identifier: CR-3
changed:
  - identifier: CR-1
...
dropped:
  - identifier: CR-2
...
conflicts: none
losses: none
```

```sh
reqseq reqif import delivery-2.reqif "Delivery 2" --mapping reqif/customer.yaml
reqseq element list --sort title
```

```text title="Output"
Listed 3 elements.
elements:
  SR-5e1d0a  draft  Measure gusts
  SR-41c165  draft  Measure the direction
  SR-c67baa  draft  Measure the wind
total: 3
```

With a conflict, add `--take CR-1` or `--keep CR-1`. Write your statement, and export the source's statements:

```sh
reqseq element update SR-c67baa --set "statement=Agreed, one value per second."
reqseq reqif export statements.reqif --mapping reqif/customer.yaml --statements
```

```text title="Output"
Exported 3 elements and 0 relations to statements.reqif; 2 elements without a statement.
file: statements.reqif
elements: 3
relations: 0
withoutStatement: 2
exportedElements: SR-..., SR-..., SR-...
elementsWithoutStatement: SR-..., SR-...
files: none
No problems.
```

In the source's model:

```sh
reqseq reqif export customer.reqif --mapping reqif/customer.yaml --source-model
```

```text title="Output"
Exported 3 elements and 0 relations to customer.reqif.
file: customer.reqif
elements: 3
relations: 0
exportedElements: SR-..., SR-..., SR-...
elementsWithoutStatement: none
files: none
No problems.
```

A package or any selection (`--ids`, `--filter`, `--where-type`) exports the same way; `--omit-properties` leaves properties out:

```sh
reqseq element create package "Sensor"
```

```text title="Output"
Created Package PKG-65ba20; 1 file written.
PKG-65ba20  draft  Sensor
...
```

```sh
reqseq element update SR-c67baa --set 'packages=["PKG-65ba20"]'
reqseq reqif export sensor.reqif --package PKG-65ba20
reqseq reqif export all.reqif --where-type system-requirement --omit-properties statement
```

```text title="Output"
Exported 3 elements and 1 relation to all.reqif.
file: all.reqif
elements: 3
relations: 1
exportedElements: SR-..., SR-..., SR-...
elementsWithoutStatement: none
files: none
No problems.
```

## API

Paths are relative to the workspace and must lie inside its repositories. With the [local API](/concepts/cli-api-and-mcp/#api) running in the workspace, and its token:

```http
POST /v1/commands/reqif.analyze

{ "file": "delivery-2.reqif", "mapping": "reqif/customer.yaml" }
```

```http
POST /v1/commands/reqif.saveMapping

{ "mapping": { "reqseq-reqif-mapping": 1, "source": { "name": "Customer" }, "types": [{ "source": "Customer Requirement", "type": "system-requirement" }], "attributes": [{ "source": "ReqIF.Name", "property": "title" }, { "source": "ReqIF.Text", "property": "text" }, { "source": "Internal Note", "omit": true }], "statement": { "property": "statement", "attribute": "Supplier Statement" } } }
```

```http
POST /v1/commands/reqif.import

{ "file": "delivery-2.reqif", "delivery": "Delivery 2", "mapping": "reqif/customer.yaml" }
```

```http
POST /v1/commands/reqif.export

{ "output": "sensor.reqif", "selection": { "package": "PKG-65ba20" }, "omitProperties": ["statement"] }
```

```http
POST /v1/commands/reqif.export

{ "output": "statements.reqif", "mapping": "reqif/customer.yaml", "statements": true }
```

```http
POST /v1/commands/reqif.export

{ "output": "customer.reqif", "mapping": "reqif/customer.yaml", "sourceModel": true }
```

## MCP

An agent connected to `reqseq mcp` calls the same commands as tools:

```json
{ "name": "reqif_analyze", "arguments": { "file": "delivery-2.reqif", "mapping": "reqif/customer.yaml" } }
```

```json
{
  "name": "reqif_saveMapping",
  "arguments": {
    "mapping": {
      "reqseq-reqif-mapping": 1,
      "source": { "name": "Customer" },
      "types": [{ "source": "Customer Requirement", "type": "system-requirement" }],
      "attributes": [
        { "source": "ReqIF.Name", "property": "title" },
        { "source": "ReqIF.Text", "property": "text" },
        { "source": "Internal Note", "omit": true }
      ],
      "statement": { "property": "statement", "attribute": "Supplier Statement" }
    }
  }
}
```

```json
{ "name": "reqif_import", "arguments": { "file": "delivery-2.reqif", "delivery": "Delivery 2", "mapping": "reqif/customer.yaml" } }
```

```json
{ "name": "reqif_export", "arguments": { "output": "sensor.reqif", "selection": { "package": "PKG-65ba20" } } }
```

```json
{ "name": "reqif_export", "arguments": { "output": "statements.reqif", "mapping": "reqif/customer.yaml", "statements": true } }
```

```json
{ "name": "reqif_export", "arguments": { "output": "customer.reqif", "mapping": "reqif/customer.yaml", "sourceModel": true } }
```

The reference has every option of [reqif.analyze](/reference/commands/reqif-analyze/), [reqif.saveMapping](/reference/commands/reqif-save-mapping/), [reqif.import](/reference/commands/reqif-import/) and [reqif.export](/reference/commands/reqif-export/), and the [mapping file](/reference/formats/reqif-mapping/) has every entry.
