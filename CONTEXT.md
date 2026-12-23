# Proptest

Sets up agent-driven property testing in a project by installing skills
and the tools they need from several upstream publishers.

## Language

**Provider**:
An upstream publisher whose property-testing tools a developer can choose
as a group. There are two: antithesis and inanna-malick.
_Avoid_: Vendor, branch, family

**Pack**:
One installable choice under a provider, made up of skills and any npm
packages they need. The packs are hegel, bombadil, proptest-praxis and
proptest-campaign.
_Avoid_: Bundle, kit, plugin

**Root skill**:
The skill an inanna-malick pack is named after. The other skills in the
pack are there because the root skill uses them.
_Avoid_: Main skill, entry skill

**Bundled skill**:
A skill whose text ships in this package instead of being fetched from a
source.
_Avoid_: Vendored skill, local skill, built-in skill

**Source**:
A GitHub repository that skills are fetched from. One provider can have
several sources.
_Avoid_: Path, origin
