"""Generate Pydantic models from the shared JSON Schema."""

from pathlib import Path

from datamodel_code_generator import DataModelType, Formatter, InputFileType, generate
from datamodel_code_generator.format import PythonVersion

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = ROOT.parents[1] / "packages/schema/contracts.schema.json"
OUTPUT = ROOT / "src/fretsight_worker/contracts.py"


def main() -> None:
    generate(
        SCHEMA,
        input_file_type=InputFileType.JsonSchema,
        output=OUTPUT,
        output_model_type=DataModelType.PydanticV2BaseModel,
        target_python_version=PythonVersion.PY_312,
        field_constraints=False,
        use_standard_collections=True,
        use_union_operator=True,
        use_double_quotes=True,
        disable_timestamp=True,
        enum_field_as_literal="all",
        use_title_as_name=True,
        collapse_root_models=True,
        formatters=[Formatter.RUFF_FORMAT],
    )


if __name__ == "__main__":
    main()
