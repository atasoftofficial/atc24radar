#pragma once

#include "aircraft_shapes.h"

#include <string>

namespace atc {

const aircraft::Shape* shapeForType(const std::string& value);

} // namespace atc
