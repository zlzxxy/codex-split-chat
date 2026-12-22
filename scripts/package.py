from pathlib import Path
import json
import sys
import xml.etree.ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parent.parent
manifest = json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))
license_path = 'extension/LICENSE.txt'
default_destination = ROOT / 'dist' / f"codex-split-chat-{manifest['version']}.vsix"
destination = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else default_destination
destination.parent.mkdir(parents=True, exist_ok=True)

vsix = ET.Element('PackageManifest', {
    'Version': '2.0.0',
    'xmlns': 'http://schemas.microsoft.com/developer/vsx-schema/2011',
})
metadata = ET.SubElement(vsix, 'Metadata')
ET.SubElement(metadata, 'Identity', {
    'Id': manifest['name'], 'Version': manifest['version'],
    'Publisher': manifest['publisher'], 'Language': 'zh-CN',
})
ET.SubElement(metadata, 'DisplayName').text = manifest['displayName']
ET.SubElement(metadata, 'Description', {'xml:space': 'preserve'}).text = manifest['description']
ET.SubElement(metadata, 'License').text = license_path
ET.SubElement(metadata, 'Categories').text = ','.join(manifest['categories'])
ET.SubElement(metadata, 'Tags').text = ','.join(manifest['keywords'])
ET.SubElement(metadata, 'Icon').text = 'extension/' + manifest['icon']
properties = ET.SubElement(metadata, 'Properties')
ET.SubElement(properties, 'Property', {'Id': 'Microsoft.VisualStudio.Code.Engine', 'Value': manifest['engines']['vscode']})
ET.SubElement(properties, 'Property', {'Id': 'Microsoft.VisualStudio.Code.ExtensionKind', 'Value': ','.join(manifest['extensionKind'])})
targets = ET.SubElement(vsix, 'Installation')
ET.SubElement(targets, 'InstallationTarget', {'Id': 'Microsoft.VisualStudio.Code'})
ET.SubElement(vsix, 'Dependencies')
assets = ET.SubElement(vsix, 'Assets')
ET.SubElement(assets, 'Asset', {'Type': 'Microsoft.VisualStudio.Code.Manifest', 'Path': 'extension/package.json', 'Addressable': 'true'})
ET.SubElement(assets, 'Asset', {'Type': 'Microsoft.VisualStudio.Services.Content.Details', 'Path': 'extension/README.md', 'Addressable': 'true'})
ET.SubElement(assets, 'Asset', {'Type': 'Microsoft.VisualStudio.Services.Icons.Default', 'Path': 'extension/' + manifest['icon'], 'Addressable': 'true'})
ET.SubElement(assets, 'Asset', {'Type': 'Microsoft.VisualStudio.Services.Content.Changelog', 'Path': 'extension/CHANGELOG.md', 'Addressable': 'true'})
ET.SubElement(assets, 'Asset', {'Type': 'Microsoft.VisualStudio.Services.Content.License', 'Path': license_path, 'Addressable': 'true'})

content_types = ET.Element('Types', {'xmlns': 'http://schemas.openxmlformats.org/package/2006/content-types'})
for extension, mime in {
    'vsixmanifest': 'text/xml', 'json': 'application/json', 'js': 'application/javascript',
    'css': 'text/css', 'svg': 'image/svg+xml', 'md': 'text/markdown', 'png': 'image/png',
    'txt': 'text/plain',
}.items():
    ET.SubElement(content_types, 'Default', {'Extension': extension, 'ContentType': mime})

files = [ROOT / 'CHANGELOG.md', ROOT / 'package.json']
for folder in ('src', 'media'):
    files.extend(sorted(file for file in (ROOT / folder).iterdir() if file.is_file()))
with ZipFile(destination, 'w', compression=ZIP_DEFLATED) as package:
    package.writestr('extension.vsixmanifest', ET.tostring(vsix, encoding='utf-8', xml_declaration=True))
    package.writestr('[Content_Types].xml', ET.tostring(content_types, encoding='utf-8', xml_declaration=True))
    package.write(ROOT / manifest['vsce']['readmePath'], 'extension/README.md')
    package.write(ROOT / 'LICENSE', license_path)
    for file in files:
        package.write(file, 'extension/' + file.relative_to(ROOT).as_posix())
print(destination.name)
