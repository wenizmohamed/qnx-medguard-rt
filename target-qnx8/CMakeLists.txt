cmake_minimum_required(VERSION 3.20)
project(qnx_medguard_rt LANGUAGES C)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)

add_compile_options(-Wall -Wextra -Werror -O2)
add_compile_definitions(_QNX_SOURCE)

add_executable(medguard_resmgr
    medguard_resmgr.c
    medguard_protocol.h
)
target_link_libraries(medguard_resmgr PRIVATE slog2 m)

add_executable(fault_injector
    fault_injector.c
    medguard_protocol.h
)
