"""Engine tools the web app calls directly (POST /api/tool/<name>): the Deck Builder's replacement finder."""


def run_tool(engine, name, args, owned):
    if name != "find_replacements":
        return {"error": f"Unknown tool {name}"}
    args = dict(args or {})
    args.pop("owned", None)
    # Only rank for an archetype the engine knows; otherwise let it pick the card's most common one.
    arch = args.get("archetype")
    if arch and arch.lower() not in {a.lower() for a in list(engine.archetypes) + list(engine.themes)}:
        args.pop("archetype")
    try:
        return engine.find_replacements(owned=owned, **args)
    except TypeError as e:
        return {"error": f"Bad arguments for {name}: {e}"}
